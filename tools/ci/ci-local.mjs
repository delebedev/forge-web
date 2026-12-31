// The Web CI lanes a diff selects, with their local commands (docs/ci.md, "Local CI lanes").
// Scope comes from ci_scope.py, as in Web CI.
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { basename, delimiter, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

export const BROWSER_ASSETS = 'client/public/browser-engine/release.json'

/**
 * One entry per Web CI lane (`job` is its workflow job), in local run order. `scope` is `all` for
 * what every run does, `web` for what documentation-only runs skip and `full` for jobs only
 * full-scope runs start. `assets` lanes serve the browser engine `bun run browser:assets` builds.
 * A lane with `ciOnly` has no local equivalent. ci-local.test.mjs holds the jobs, scopes and
 * commands to web-ci.yml.
 */
export const JOBS = [
  {
    lane: 'docs',
    job: 'changes',
    scope: 'all',
    cost: 'instant: relative links and anchors in Markdown',
    commands: ['node tools/ci/docs-links.mjs'],
  },
  {
    lane: 'classify',
    job: 'changes',
    scope: 'web',
    cost: 'fast: CI selection and script unit tests',
    commands: [
      'node --test tools/ci/docs-links.test.mjs tools/ci/ci-proof.test.mjs tools/ci/leyline-pin.test.mjs tools/ci/runtime-artifact.test.mjs tools/ci/engine-cache.test.mjs',
      'for group in browser-engine/tools tools/ci tools/release; do python3 -m unittest discover -s "$group" -p "test_*.py" || exit; done',
    ],
  },
  {
    lane: 'ui',
    job: 'ui',
    scope: 'web',
    cost: 'minutes: bun run check, browser driver and transport',
    commands: [
      'bun run check && node --test tools/ci/ci-browser-selection.test.mjs tools/ci/ci-local.test.mjs tools/ci/ci-workflow.test.mjs',
      'node --test --experimental-strip-types tools/browser-driver/executor.browser.test.ts && bun x tsc -p tools/browser-driver/tsconfig.json',
      'bun run e2e transport --workers=1 --output=test-results/transport',
    ],
  },
  {
    lane: 'frontend',
    job: 'frontend',
    scope: 'web',
    cost: 'build and SEO checks in Chromium',
    commands: ['bun run build:ci', 'bun run seo:check'],
  },
  {
    lane: 'storybook',
    job: 'storybook',
    scope: 'web',
    cost: 'minutes: Playwright Chromium',
    commands: [
      'bun run build-storybook',
      'bun x playwright test -c e2e/storybook/storybook.config.ts --output=test-results/storybook',
    ],
  },
  {
    lane: 'server',
    job: 'server',
    scope: 'full',
    cost: 'minutes: server tests, binary builds, HTTP parity',
    commands: [
      'bun run gre:proto:check',
      'bun run server:check && bun run server:build:release && bun run server:build && bun run runtime:check --no-build',
      // Parity reads the distribution through its seal, which CI writes in its own step.
      'node tools/ci/runtime-artifact.mjs seal server server/build/install/server',
      'FORGE_WEB_SERVER_DIST=server/build/install/server bun run server:parity',
    ],
  },
  {
    lane: 'browser-runtime',
    job: 'browser-runtime',
    scope: 'full',
    cost: 'slow: JVM, catalog and Wasm engine build; writes the browser assets',
    commands: [
      'node tools/dev/bootstrap.mjs --prepare-only',
      'bun run browser:assets',
      'node tools/release/check-release-assets.mjs client/public',
    ],
  },
  {
    lane: 'browser-runtime-checks',
    job: 'browser-runtime-test',
    scope: 'full',
    cost: 'minutes: browser-engine Gradle checks',
    commands: [
      'node tools/dev/bootstrap.mjs --prepare-only',
      './leyline/gradlew -p browser-engine check',
    ],
  },
  {
    lane: 'wasm-parity',
    job: 'wasm-parity',
    scope: 'full',
    cost: 'slow: compiles the module if it changed, then plays the parity games (about 11 minutes); needs Node 26',
    commands: [
      'node tools/dev/bootstrap.mjs --prepare-only',
      './leyline/gradlew -p browser-engine wasmParity',
    ],
  },
  {
    lane: 'engine-messages',
    job: 'engine-messages',
    scope: 'full',
    assets: true,
    cost: 'needs browser assets and Node 26: a few seconds per saved prompt',
    commands: ['bun run engine:messages --check'],
  },
  {
    lane: 'product',
    job: 'runtime',
    scope: 'full',
    assets: true,
    cost: 'needs browser assets: product browser journeys',
    commands: ['bun run e2e product --workers=1'],
  },
  {
    lane: 'engine',
    job: 'runtime',
    scope: 'full',
    assets: true,
    cost: 'needs browser assets: engine browser journeys',
    commands: ['bun run e2e engine --workers=1'],
  },
  {
    lane: 'report',
    job: 'report',
    scope: 'web',
    ciOnly: 'summarises the run from GitHub Actions job metadata',
  },
  {
    lane: 'gate',
    job: 'gate',
    scope: 'all',
    ciOnly: 'combines the GitHub job results; the lanes above are its inputs',
  },
  {
    lane: 'match-copies',
    job: 'match-copies',
    scope: 'dispatch',
    ciOnly: 'plays the engine copy test in three browsers; started by hand',
  },
  // Runs only on the Leyline pin branch's dispatched runs, never for a pull request.
  { lane: 'pin-chain', job: 'pin-chain', scope: 'dispatch', ciOnly: 'starts a GitHub workflow' },
]

export function plan(kind) {
  const scopes = { docs: ['all'], web: ['all', 'web'], full: ['all', 'web', 'full'] }[kind]
  return JOBS.filter((job) => scopes.includes(job.scope))
}

export function parseArgs(argv) {
  const args = argv[0] === '--' ? argv.slice(1) : [...argv]
  const options = { all: false, base: undefined, lanes: [] }
  while (args.length) {
    const arg = args.shift()
    if (arg === '--all') {
      options.all = true
    } else if (arg === '--base') {
      options.base = args.shift()
      if (!options.base) {
        throw new Error('--base needs a revision')
      }
    } else if (arg.startsWith('-')) {
      throw new Error(`Unknown option ${arg}`)
    } else {
      options.lanes.push(arg)
    }
  }
  if (options.all && options.lanes.length) {
    throw new Error('Pass lane names or --all, not both')
  }
  return options
}

function git(...args) {
  return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
}

function printPlan(selected, context) {
  const { kind, label } = context
  console.log(`Web CI lanes for ${label}:`)
  console.log(
    {
      docs: 'Scope docs (Markdown only): documentation links',
      web: 'Scope web (docs, styles, stories, unit tests or tooling only): no runtime builds or journeys',
      full: 'Scope full: runtime builds and product and engine journeys',
    }[kind],
  )
  if (context.dirty) {
    console.log('Note: uncommitted changes are not in this plan; CI selects from commits.')
  }
  const assets = existsSync(BROWSER_ASSETS)
  for (const lane of selected) {
    console.log(`\n${lane.lane}  [${lane.ciOnly ? 'CI only' : lane.cost}]`)
    if (lane.ciOnly) {
      console.log(`  no local equivalent: ${lane.ciOnly}`)
    }
    if (lane.assets && !assets) {
      console.log(
        `  missing ${BROWSER_ASSETS}: run the browser-runtime lane or bun run browser:assets first`,
      )
    }
    for (const command of lane.commands ?? []) {
      console.log(`  $ ${command}`)
    }
  }
  const skipped = JOBS.filter((job) => job.scope !== 'dispatch' && !selected.includes(job))
  if (skipped.length) {
    console.log(`\nNot run by CI for this diff: ${skipped.map((job) => job.lane).join(', ')}`)
  }
  console.log(
    '\nRun lanes: bun run ci:local -- <lane> [<lane>...], or --all for every local lane above.',
  )
}

/**
 * The environment lane commands run in. bunfig.toml's `run.bun` puts a `bun-node-*` directory
 * whose `node` is Bun ahead of PATH for package scripts; CI runs these commands with Node.
 */
export function laneEnv(env = process.env) {
  const path = (env.PATH ?? '')
    .split(delimiter)
    .filter((dir) => !basename(dir).startsWith('bun-node-'))
    .join(delimiter)
  return { ...env, PATH: path }
}

/** Fails on a CI-only job or a lane name no run has, before anything reads Git or runs. */
export function checkLaneNames(names) {
  const ciOnly = JOBS.filter((job) => job.ciOnly && names.includes(job.lane))
  if (ciOnly.length) {
    throw new Error(
      `${ciOnly.map((job) => `${job.lane} runs only in CI (${job.ciOnly})`).join('; ')}. Nothing was run.`,
    )
  }
  const known = JOBS.filter((job) => !job.ciOnly).map((job) => job.lane)
  const unknown = names.filter((name) => !known.includes(name))
  if (unknown.length) {
    throw new Error(`Unknown lane ${unknown.join(', ')}; lanes: ${known.join(', ')}`)
  }
}

function runLanes(names, selected) {
  // A lane this diff does not select still runs when named, with full-scope commands.
  for (const name of names) {
    const lane = JOBS.find((entry) => entry.lane === name)
    if (!selected.includes(lane)) {
      console.log(`\n== ${name}: not selected by CI for this diff; running it as asked`)
    } else {
      console.log(`\n== ${name}`)
    }
    if (lane.assets && !existsSync(BROWSER_ASSETS)) {
      console.error(
        `ci:local: ${name} needs ${BROWSER_ASSETS}; run the browser-runtime lane or bun run browser:assets first`,
      )
      return 1
    }
    for (const command of lane.commands) {
      console.log(`$ ${command}`)
      const result = spawnSync('bash', ['-eo', 'pipefail', '-c', command], {
        stdio: 'inherit',
        env: laneEnv(),
      })
      if (result.status !== 0) {
        console.error(
          `ci:local: ${name} failed (exit ${result.status ?? result.signal}): ${command}`,
        )
        return result.status || 1
      }
    }
  }
  console.log(`\nci:local: passed ${names.join(', ')}`)
  return 0
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const options = parseArgs(process.argv.slice(2))
    checkLaneNames(options.lanes)
    process.chdir(git('rev-parse', '--show-toplevel'))
    const base = git(
      'rev-parse',
      '--verify',
      `${options.base ?? git('merge-base', 'origin/main', 'HEAD')}^{commit}`,
    )
    const kind = execFileSync('python3', ['tools/ci/ci_scope.py', '.', base], {
      encoding: 'utf8',
    }).trim()
    const selected = plan(kind)
    if (!options.all && !options.lanes.length) {
      const label = `${git('rev-parse', '--abbrev-ref', 'HEAD')} against ${options.base ?? 'origin/main'} (base ${base.slice(0, 10)})`
      printPlan(selected, {
        kind,
        label,
        dirty: git('status', '--porcelain', '--ignore-submodules=dirty') !== '',
      })
      process.exit(0)
    }
    const names = options.all
      ? selected.filter((lane) => !lane.ciOnly).map((lane) => lane.lane)
      : options.lanes
    process.exit(runLanes(names, selected))
  } catch (error) {
    console.error(`ci:local: ${error.message}`)
    process.exit(2)
  }
}
