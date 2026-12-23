import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import YAML from 'yaml'

import { representatives } from './ci-browser-selection.mjs'
import { JOBS, laneEnv, laneNames, namedLanes, parseArgs, plan } from './ci-local.mjs'
import { PR_LANES } from './ci-lanes.mjs'

const workflow = YAML.parse(readFileSync('.github/workflows/web-ci.yml', 'utf8'))
const BASE = 'a'.repeat(40)
// Each spec holds its representative cases, one per line.
const read = (file) =>
  Object.values(representatives)
    .flatMap((cases) => cases[file] ?? [])
    .map((title) => `test('${title}', async () => {})`)
    .join('\n')
const explain = (kind, breadth = 'pr', paths = ['client/src/app.ts']) => ({
  paths,
  kind,
  'full-scope-paths': kind === 'full' ? paths : [],
  breadth: { product: breadth, gre: breadth, catalog: breadth },
  'full-breadth-paths': { product: [], gre: [], catalog: [] },
})

test('every Web CI job has one local lane with the same scope', () => {
  assert.deepEqual(JOBS.map((job) => job.job).sort(), Object.keys(workflow.jobs).sort())
  const fullScope = (name) => {
    const job = workflow.jobs[name]
    const needs = [job.needs ?? []].flat()
    // Browser Local has no condition of its own: it follows the browser runtime build.
    return job.if ? /kind == 'full'/.test(job.if) : needs.includes('browser-runtime')
  }
  for (const job of JOBS) {
    if (job.scope === 'dispatch') {
      assert.match(workflow.jobs[job.job].if, /workflow_dispatch/)
    } else {
      assert.equal(fullScope(job.job), job.scope === 'full', job.job)
    }
  }
})

test('every local command is a command its CI job runs', () => {
  const env = Object.values(workflow.env).join('\n')
  for (const job of JOBS.filter((job) => job.commands)) {
    const runs = workflow.jobs[job.job].steps.map((step) => step.run ?? '').join('\n')
    for (const command of job.commands) {
      assert.ok(runs.includes(command) || env.includes(command), `${job.lane}: ${command}`)
    }
  }
  // Every measured step of a job runs one of its lane's commands, so a step added to a job needs
  // a local command too. The runtime lanes' step is the lane plan, checked below.
  const expand = (command) => command.replace(/^\$([A-Z_]+)$/, (_, name) => workflow.env[name])
  for (const job of JOBS.filter((job) => job.commands)) {
    for (const step of workflow.jobs[job.job].steps) {
      // On an engine cache hit CI runs only the release step that `browser:assets` ends with.
      if (String(step.if ?? '').includes("steps.engine-cache.outputs.hit == 'true'")) {
        continue
      }
      const measured = /ci-measure\.py \S+ bash -eo pipefail -c (['"])(.*)\1$/m.exec(step.run ?? '')
      if (measured) {
        const command = expand(measured[2])
        assert.ok(
          job.commands.some((local) => command.includes(local)),
          `${job.lane}: no local command for ${command}`,
        )
      }
    }
  }
  // The runtime lanes run the lane plan with the same arguments as the generated command.
  const runtime = workflow.jobs.runtime.steps.map((step) => step.run ?? '').join('\n')
  assert.match(runtime, /ci-lanes\.mjs run "\$SHARD" "\$BASE_SHA" --workers=1 --max-failures=2/)
  assert.equal(
    workflow.jobs.runtime.strategy.matrix.include,
    '${{ fromJSON(needs.changes.outputs.lanes) }}',
  )
})

test('a light diff selects only the jobs every run starts', () => {
  const lanes = plan(explain('web'), BASE, read)
  assert.deepEqual(
    lanes.map((lane) => lane.lane),
    ['classify', 'ui', 'storybook', 'report', 'gate'],
  )
  assert.ok(lanes.every((lane) => lane.why === 'every pull request run'))
  assert.deepEqual(
    lanes.filter((lane) => lane.ciOnly).map((lane) => lane.commands),
    [[], []],
  )
})

test('a full diff adds the runtime builds and one journeys lane per pull request CI lane', () => {
  const lanes = plan(explain('full', 'pr', ['server/app.ts']), BASE, read)
  const names = lanes.map((lane) => lane.lane)
  assert.deepEqual(names, [
    'classify',
    'ui',
    'storybook',
    'server',
    'browser-runtime',
    'browser-runtime-checks',
    'wasm-parity',
    'engine-messages',
    'browser-local',
    ...Array.from({ length: PR_LANES }, (_, i) => `journeys-${i + 1}`),
    'report',
    'gate',
  ])
  assert.deepEqual(
    names,
    laneNames().filter((name) => !/^journeys-[3-6]$/.test(name)),
  )
  const server = lanes.find((lane) => lane.lane === 'server')
  assert.equal(server.why, 'full scope: server/app.ts')
  const journeys = lanes.filter((lane) => lane.lane.startsWith('journeys-'))
  journeys.forEach((lane, i) => {
    assert.deepEqual(lane.commands, [
      `BREADTH_PRODUCT=pr BREADTH_GRE=pr BREADTH_CATALOG=pr node tools/ci/ci-lanes.mjs run ${i + 1}/${PR_LANES} ${BASE} --workers=1 --max-failures=2`,
    ])
    assert.match(lane.why, /^full scope: server\/app\.ts; /)
  })
  // The engine suite always runs in full, so some lane names it at full breadth.
  assert.ok(journeys.some((lane) => /engine full \(\d+ specs?\)/.test(lane.why)))
})

test('arguments name lanes or every selected lane, never both', () => {
  assert.deepEqual(parseArgs(['--', 'ui', 'server']), {
    all: false,
    base: undefined,
    lanes: ['ui', 'server'],
  })
  assert.deepEqual(parseArgs(['--all', '--base', 'HEAD~1']), {
    all: true,
    base: 'HEAD~1',
    lanes: [],
  })
  assert.throws(() => parseArgs(['--all', 'ui']), /not both/)
  assert.throws(() => parseArgs(['--base']), /needs a revision/)
  assert.throws(() => parseArgs(['--fast']), /Unknown option/)
})

test('an unknown lane fails before anything reads Git', () => {
  // CI's shallow checkout has no origin/main, so this must not get as far as the merge base.
  const result = spawnSync('node', ['tools/ci/ci-local.mjs', 'nope'], {
    encoding: 'utf8',
    env: { ...process.env, GIT_DIR: '/nonexistent' },
  })
  assert.equal(result.status, 2)
  assert.match(result.stderr, /Unknown lane nope; lanes: classify, ui, storybook/)
})

test('naming a CI-only job rejects the whole request before a lane runs or Git is read', () => {
  const ciOnly = JOBS.filter((job) => job.ciOnly).map((job) => job.lane)
  assert.ok(ciOnly.length > 0)
  for (const lane of ciOnly) {
    for (const names of [[lane], ['classify', lane]]) {
      const result = spawnSync('node', ['tools/ci/ci-local.mjs', ...names], {
        encoding: 'utf8',
        env: { ...process.env, GIT_DIR: '/nonexistent' },
      })
      assert.equal(result.status, 2, names.join(' '))
      assert.match(result.stderr, new RegExp(`${lane} runs only in CI`))
      assert.equal(result.stdout, '')
    }
  }
})

test('the plan names the WebKit check the first journeys lane skips', () => {
  const webkit = workflow.jobs.runtime.steps.some(
    (step) => step.env?.FORGE_WEB_ENGINE_BROWSER === 'webkit',
  )
  const journeys = plan(explain('full', 'pr', ['server/app.ts']), BASE, read).filter((lane) =>
    lane.lane.startsWith('journeys-'),
  )
  assert.deepEqual(
    journeys.map((lane) => /WebKit/.test(lane.ciExtra ?? '')),
    journeys.map((_, i) => webkit && i === 0),
  )
})

test('lane commands run with Node, not the Bun alias of package scripts', () => {
  const env = laneEnv({
    PATH: '/private/tmp/bun-node-af24e281e:/opt/homebrew/bin:/usr/bin',
    HOME: '/home',
  })
  assert.deepEqual(env, { PATH: '/opt/homebrew/bin:/usr/bin', HOME: '/home' })
})

test('naming a journeys lane beyond the plan fails with the lane count', () => {
  const representative = explain('full', 'pr', ['server/app.ts'])
  assert.equal(
    namedLanes(['journeys-2', 'server'], representative, BASE, read).filter((lane) =>
      lane.lane.startsWith('journeys-'),
    ).length,
    PR_LANES,
  )
  assert.throws(
    () => namedLanes(['journeys-5'], representative, BASE, read),
    /^Error: journeys-5 not in this diff's plan: it runs 2 journeys lanes/,
  )
  // At full breadth every CI lane is in the plan.
  assert.ok(namedLanes(['journeys-6'], explain('full', 'full', ['server/app.ts']), BASE, read))
})
