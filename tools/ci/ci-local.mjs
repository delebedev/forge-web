// The Web CI lanes a diff selects, with their local commands (docs/ci.md, "Local CI lanes").
// Scope and breadth come from ci_scope.py and the runtime lanes from ci-lanes.mjs, as in Web CI;
// this file only maps each CI job to the commands that reproduce it on a workstation.
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { basename, delimiter, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

import { LANES, laneCount, lanes, selectedSpecs } from './ci-lanes.mjs'

export const BROWSER_ASSETS = 'client/public/browser-engine/release.json'

/**
 * One entry per Web CI job (`job`), in the order to run them locally. `scope` is `all` for
 * jobs every run starts and `full` for jobs only full-scope runs start. `assets` lanes serve
 * the browser engine `bun run browser:assets` builds. A lane with `ciOnly` has no local
 * equivalent. ci-local.test.mjs holds the jobs, scopes and commands to web-ci.yml.
 */
export const JOBS = [
  {
    lane: 'classify',
    job: 'changes',
    scope: 'all',
    cost: 'fast: CI selection and script unit tests',
    commands: [
      'node --test tools/ci/ci-proof.test.mjs tools/ci/leyline-pin.test.mjs tools/ci/runtime-artifact.test.mjs tools/ci/engine-cache.test.mjs',
      'for group in browser-engine/tools tools/ci tools/release; do python3 -m unittest discover -s "$group" -p "test_*.py" || exit; done',
    ],
  },
  {
    lane: 'ui',
    job: 'ui',
    scope: 'all',
    cost: 'minutes: bun run check and the build, then Playwright Chromium',
    commands: [
      'bun run check && node --test tools/ci/ci-browser-selection.test.mjs tools/ci/ci-lanes.test.mjs tools/ci/ci-local.test.mjs tools/ci/ci-workflow.test.mjs tools/ci/engine-list.test.mjs',
      'bun run build:ci',
      'node --test --experimental-strip-types tools/browser-driver/executor.browser.test.ts && bun x tsc -p tools/browser-driver/tsconfig.json',
      'bun run seo:check',
      'bun run e2e transport --workers=1 --output=test-results/transport',
    ],
  },
  {
    lane: 'storybook',
    job: 'storybook',
    scope: 'all',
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
    lane: 'browser-local',
    job: 'browser-local',
    scope: 'full',
    assets: true,
    cost: 'needs browser assets: saved puzzle smoke, then every bundled puzzle played at phone size in Chromium (about 5 minutes)',
    commands: [
      'bun run challenge:saved:check',
      'bun run challenge:browser:check --smoke',
      'bun run challenge:browser:check --plays',
    ],
  },
  {
    lane: 'journeys',
    job: 'runtime',
    scope: 'full',
    assets: true,
    cost: 'needs browser assets: about 11 minutes per lane at full breadth',
  },
  {
    lane: 'report',
    job: 'report',
    scope: 'all',
    ciOnly: 'summarises the run from GitHub Actions job metadata',
  },
  {
    lane: 'gate',
    job: 'gate',
    scope: 'all',
    ciOnly: 'combines the GitHub job results; the lanes above are its inputs',
  },
  // Runs only on the Leyline pin branch's dispatched runs, never for a pull request.
  { lane: 'pin-chain', job: 'pin-chain', scope: 'dispatch', ciOnly: 'starts a GitHub workflow' },
]

const shortList = (paths, limit = 4) =>
  paths.length > limit
    ? `${paths.slice(0, limit).join(', ')} (+${paths.length - limit} more)`
    : paths.join(', ')

/**
 * The lanes Web CI runs for a pull request with this `explain` output (ci_scope.py --explain)
 * against `base`, each with why it runs and its local commands; `read` reads a spec for
 * representative selection.
 */
export function plan(explain, base, read) {
  const full = explain.kind === 'full'
  const widened = `full scope: ${shortList(explain['full-scope-paths'], 2)}`
  const env = Object.entries(explain.breadth)
    .map(([suite, breadth]) => `BREADTH_${suite.toUpperCase()}=${breadth}`)
    .join(' ')
  const selected = []
  for (const job of JOBS) {
    if (job.scope === 'dispatch' || (job.scope === 'full' && !full)) {
      continue
    }
    const why = job.scope === 'all' ? 'every pull request run' : widened
    if (job.lane !== 'journeys') {
      selected.push({ ...job, why, commands: job.commands ?? [] })
      continue
    }
    // A local run checks a branch's diff, so it splits lanes as its pull request would.
    const count = laneCount('pull_request', explain.breadth)
    const specs = selectedSpecs(explain.breadth, explain.paths, read)
    lanes(count, specs).forEach(({ seconds, steps }, i) => {
      const suites = steps.map(({ suite, selectors }) => {
        const breadth = explain.breadth[suite] ?? 'full'
        const unit = breadth === 'full' ? 'spec' : 'selected case'
        return `${suite} ${breadth} (${selectors.length} ${unit}${selectors.length === 1 ? '' : 's'})`
      })
      selected.push({
        ...job,
        lane: `journeys-${i + 1}`,
        ciExtra: i === 0 ? 'one reload resume in WebKit at phone size' : undefined,
        why: `${widened}; ${suites.join(', ') || 'nothing selected, so the CI job runs no tests'}; about ${seconds} s of tests in CI`,
        commands: [
          `${env} node tools/ci/ci-lanes.mjs run ${i + 1}/${count} ${base} --workers=1 --max-failures=2`,
        ],
      })
    })
  }
  return selected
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

/** Every lane name a run can name, journeys-N included, whether or not this diff selects it. */
export function laneNames() {
  return JOBS.filter((job) => job.scope !== 'dispatch').flatMap((job) =>
    job.lane === 'journeys'
      ? Array.from({ length: LANES }, (_, i) => `journeys-${i + 1}`)
      : [job.lane],
  )
}

function git(...args) {
  return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
}

function printPlan(selected, context) {
  const { explain, label } = context
  const count = explain.paths.length
  console.log(`Web CI lanes for ${label}: ${count} changed path${count === 1 ? '' : 's'}`)
  console.log(
    explain.kind === 'full'
      ? `Scope full (runtime builds and journeys), widened by ${shortList(explain['full-scope-paths'])}`
      : 'Scope light (docs, styles, stories, unit tests or tooling only): no runtime builds or journeys',
  )
  if (explain.kind === 'full') {
    const breadths = Object.entries(explain.breadth).map(([suite, breadth]) => {
      const paths = explain['full-breadth-paths'][suite]
      return `${suite} ${breadth}${paths.length ? ` (${shortList(paths, 2)})` : ''}`
    })
    console.log(`Browser breadth: ${breadths.join(', ')}`)
  }
  if (context.dirty) {
    console.log('Note: uncommitted changes are not in this plan; CI selects from commits.')
  }
  const assets = existsSync(BROWSER_ASSETS)
  for (const lane of selected) {
    console.log(`\n${lane.lane}  [${lane.ciOnly ? 'CI only' : lane.cost}]`)
    console.log(`  why: ${lane.why}`)
    if (lane.ciOnly) {
      console.log(`  no local equivalent: ${lane.ciOnly}`)
    }
    if (lane.ciExtra) {
      console.log(`  CI also runs, and this lane skips: ${lane.ciExtra}`)
    }
    if (lane.assets && !assets) {
      console.log(
        `  missing ${BROWSER_ASSETS}: run the browser-runtime lane or bun run browser:assets first`,
      )
    }
    for (const command of lane.commands) {
      console.log(`  $ ${command}`)
    }
  }
  const skipped = JOBS.filter((job) => job.scope === 'full' && explain.kind !== 'full')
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
  const known = laneNames()
  const unknown = names.filter((name) => !known.includes(name))
  if (unknown.length) {
    throw new Error(`Unknown lane ${unknown.join(', ')}; lanes: ${known.join(', ')}`)
  }
}

/**
 * Every lane a named run can take for this diff, with full-scope commands. A diff whose suites all
 * run representative cases takes fewer journeys lanes, as its pull request would; naming one beyond
 * them fails here.
 */
export function namedLanes(names, explain, base, read) {
  const everything = plan({ ...explain, kind: 'full' }, base, read)
  const missing = names.filter((name) => !everything.some((entry) => entry.lane === name))
  if (missing.length) {
    const journeys = everything.filter((entry) => entry.lane.startsWith('journeys-')).length
    throw new Error(
      `${missing.join(', ')} not in this diff's plan: it runs ${journeys} journeys lanes, as its pull request would; lanes: ${everything.map((entry) => entry.lane).join(', ')}`,
    )
  }
  return everything
}

function runLanes(names, selected, everything) {
  // A lane this diff does not select still runs when named, with full-scope commands.
  for (const name of names) {
    const lane = everything.find((entry) => entry.lane === name)
    if (!selected.some((entry) => entry.lane === name)) {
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
    const explain = JSON.parse(
      execFileSync('python3', ['tools/ci/ci_scope.py', '.', base, '--explain'], {
        encoding: 'utf8',
      }),
    )
    const selected = plan(explain, base)
    if (!options.all && !options.lanes.length) {
      const label = `${git('rev-parse', '--abbrev-ref', 'HEAD')} against ${options.base ?? 'origin/main'} (base ${base.slice(0, 10)})`
      printPlan(selected, {
        explain,
        label,
        dirty: git('status', '--porcelain', '--ignore-submodules=dirty') !== '',
      })
      process.exit(0)
    }
    const names = options.all
      ? selected.filter((lane) => !lane.ciOnly).map((lane) => lane.lane)
      : options.lanes
    process.exit(runLanes(names, selected, namedLanes(names, explain, base)))
  } catch (error) {
    console.error(`ci:local: ${error.message}`)
    process.exit(2)
  }
}
