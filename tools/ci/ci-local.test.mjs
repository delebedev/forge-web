import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import YAML from 'yaml'

import { checkLaneNames, JOBS, laneEnv, parseArgs, plan } from './ci-local.mjs'

const workflow = YAML.parse(readFileSync('.github/workflows/web-ci.yml', 'utf8'))

test('every Web CI job is represented with the same scope', () => {
  assert.deepEqual(
    [...new Set(JOBS.map((job) => job.job))].sort(),
    Object.keys(workflow.jobs).sort(),
  )
  for (const job of JOBS) {
    const { if: jobCondition, steps } = workflow.jobs[job.job]
    // The lanes of `changes` are its steps.
    const step = job.job === 'changes' && steps.find((step) => step.run?.includes(job.commands[0]))
    const condition = (step ? step.if : jobCondition) ?? ''
    if (job.scope === 'dispatch') {
      assert.match(condition, /workflow_dispatch/)
    } else {
      assert.equal(/kind == 'full'/.test(condition), job.scope === 'full', job.lane)
      assert.equal(/kind != 'docs'/.test(condition), job.scope === 'web', job.lane)
    }
  }
})

test('every local command is a command its CI job runs', () => {
  const env = Object.values(workflow.env).join('\n')
  for (const job of JOBS.filter((job) => job.commands)) {
    const runs = workflow.jobs[job.job].steps.map((step) => step.run ?? '').join('\n')
    const localRuns = job.job === 'runtime' ? runs.replaceAll('"$LANE"', job.lane) : runs
    for (const command of job.commands) {
      assert.ok(localRuns.includes(command) || env.includes(command), `${job.lane}: ${command}`)
    }
  }
  // Every measured shell step of a job runs one of its lane's commands.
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
})

test('docs scope checks documentation links and nothing else', () => {
  assert.deepEqual(
    plan('docs').map((lane) => lane.lane),
    ['docs', 'gate'],
  )
})

test('web scope leaves out the runtime builds and lanes', () => {
  assert.deepEqual(
    plan('web').map((lane) => lane.lane),
    ['docs', 'classify', 'ui', 'frontend', 'storybook', 'report', 'gate'],
  )
})

test('full scope adds runtime builds and both static runtime lanes', () => {
  const lanes = plan('full')
  assert.deepEqual(
    lanes.map((lane) => lane.lane),
    [
      'docs',
      'classify',
      'ui',
      'frontend',
      'storybook',
      'server',
      'browser-runtime',
      'browser-runtime-checks',
      'wasm-parity',
      'engine-messages',
      'product',
      'engine',
      'report',
      'gate',
    ],
  )
  const runtime = lanes.filter((lane) => lane.job === 'runtime')
  assert.deepEqual(
    workflow.jobs.runtime.strategy.matrix.lane,
    runtime.map((lane) => lane.lane),
  )
  assert.deepEqual(
    runtime.map((lane) => lane.commands),
    [['bun run e2e product --workers=1'], ['bun run e2e engine --workers=1']],
  )
  assert.ok(runtime.every((lane) => lane.assets))
})

test('both runtime lanes can be requested by name', () => {
  assert.doesNotThrow(() => checkLaneNames(['product', 'engine']))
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
  assert.match(result.stderr, /Unknown lane nope; lanes: docs, classify, ui, frontend, storybook/)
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

test('lane commands run with Node, not the Bun alias of package scripts', () => {
  const env = laneEnv({
    PATH: '/private/tmp/bun-node-af24e281e:/opt/homebrew/bin:/usr/bin',
    HOME: '/home',
  })
  assert.deepEqual(env, { PATH: '/opt/homebrew/bin:/usr/bin', HOME: '/home' })
})
