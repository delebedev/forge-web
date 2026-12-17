import assert from 'node:assert/strict'
import {
  chmodSync,
  copyFileSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { representatives, suites } from './ci-browser-selection.mjs'
import {
  CURATED,
  LANES,
  PR_LANES,
  laneCommand,
  laneCount,
  laneMatrix,
  lanePlan,
  lanes,
  measuredSeconds,
  specSeconds,
} from './ci-lanes.mjs'

// Each spec holds its representative cases, one per line.
const read = (file) =>
  Object.values(representatives)
    .flatMap((cases) => cases[file] ?? [])
    .map((title) => `test('${title}', async () => {})`)
    .join('\n')
const allFiles = (plan) => plan.flatMap((lane) => Object.values(lane.suites).flat())

test('the lanes run every journey spec and the curated replays exactly once', () => {
  for (const count of [LANES, PR_LANES]) {
    const plan = lanes(count)
    assert.equal(plan.length, count)
    assert.deepEqual([...allFiles(plan)].sort(), [...Object.values(suites).flat(), CURATED].sort())
  }
  const plan = lanes()
  for (const [suite, specs] of Object.entries(suites)) {
    for (const lane of plan) {
      for (const file of lane.suites[suite] ?? []) {
        assert.ok(specs.includes(file), file)
      }
    }
  }
})

test('measured lanes stay within a short test of each other', () => {
  const plan = lanes()
  const loads = plan.map((lane) => lane.seconds)
  // A spec added since the last refresh counts 30 seconds, so it may tip one lane by that much.
  const seconds = measuredSeconds()
  const measured = allFiles(plan).every((file) => file in seconds)
  assert.ok(Math.max(...loads) - Math.min(...loads) <= (measured ? 30 : 60), loads.join(' '))
  // Suites stay together: no more suite starts than the old count shards had (13 and the replays).
  const starts = plan.reduce((sum, lane) => sum + Object.keys(lane.suites).length, 0)
  assert.ok(starts <= 14, String(starts))
})

test('an unmeasured spec still lands in exactly one lane', () => {
  const plan = lanes(LANES, {})
  assert.equal(allFiles(plan).length, Object.values(suites).flat().length + 1)
})

test('a lane runs its own files in full and the selected cases of its files at pr breadth', () => {
  const lane = {
    suites: {
      product: ['e2e/product/decks.spec.ts', 'e2e/product/draft.spec.ts'],
      gre: ['e2e/match/gre-sounds.spec.ts'],
      engine: ['e2e/engine/core.spec.ts'],
      curated: [CURATED],
    },
  }
  const full = { product: 'full', gre: 'full', catalog: 'full' }
  assert.deepEqual(lanePlan(lane, full, [], read), [
    { suite: 'product', selectors: lane.suites.product },
    { suite: 'gre', selectors: lane.suites.gre },
    { suite: 'engine', selectors: lane.suites.engine },
    { suite: 'curated', selectors: [CURATED] },
  ])
  const pr = { product: 'pr', gre: 'pr', catalog: 'pr' }
  // decks has a representative; draft changed; nothing in gre-sounds is selected, so gre is left out.
  assert.ok('e2e/product/decks.spec.ts' in representatives.product)
  assert.deepEqual(lanePlan(lane, pr, ['e2e/product/draft.spec.ts'], read), [
    {
      suite: 'product',
      selectors: ['e2e/product/draft.spec.ts', 'e2e/product/decks.spec.ts:1'],
    },
    { suite: 'engine', selectors: lane.suites.engine },
    { suite: 'curated', selectors: [CURATED] },
  ])
  // A stale representative widens this lane's suite to its own files, never the whole suite.
  const stale = () => 'nothing here'
  assert.deepEqual(lanePlan({ suites: { product: lane.suites.product } }, pr, [], stale), [
    { suite: 'product', selectors: lane.suites.product },
  ])
})

test('each suite in a lane writes its own output directory', () => {
  const extra = ['--workers=1', '--max-failures=2']
  assert.deepEqual(
    laneCommand('journeys-2', { suite: 'engine', selectors: ['e2e/engine/core.spec.ts'] }, extra),
    [
      'bun',
      'run',
      'e2e',
      'engine',
      'e2e/engine/core.spec.ts',
      ...extra,
      '--output=test-results/journeys-2-engine',
    ],
  )
  assert.deepEqual(laneCommand('journeys-2', { suite: 'curated', selectors: [CURATED] }, extra), [
    'bun',
    'x',
    'playwright',
    'test',
    '-c',
    CURATED,
    ...extra,
    '--output=test-results/journeys-2-curated',
  ])
})

test('measured seconds sum every test attempt per spec file', () => {
  const report = {
    suites: [
      {
        specs: [
          {
            file: 'match/a.spec.ts',
            tests: [{ results: [{ duration: 1500 }, { duration: 500 }] }],
          },
        ],
        suites: [
          { specs: [{ file: 'match/a.spec.ts', tests: [{ results: [{ duration: 1000 }] }] }] },
        ],
      },
    ],
  }
  assert.deepEqual(specSeconds([report]), { 'e2e/match/a.spec.ts': 3 })
  assert.match(JSON.parse(readFileSync('scripts/ci/journey-seconds.json', 'utf8')).source, /full/)
})

test('a lane runs every suite after one fails, fails at the end and widens on missing history', () => {
  const index = lanes().findIndex((lane) => Object.keys(lane.suites).length >= 2) + 1
  assert.ok(index > 0)
  const plan = lanes()[index - 1]
  const [first, ...rest] = Object.keys(plan.suites)
  const dir = mkdtempSync(join(tmpdir(), 'ci-lanes-'))
  try {
    // A fake bun prints its arguments and fails the suite named in CI_FAIL_OUTPUT.
    const bun = join(dir, 'bun')
    writeFileSync(
      bun,
      '#!/bin/sh\nprintf "%s\\n" "$@"\nfor a in "$@"; do [ "$a" = "$CI_FAIL_OUTPUT" ] && exit 3; done\nexit 0\n',
    )
    chmodSync(bun, 0o755)
    const run = (env) =>
      spawnSync(
        process.execPath,
        ['scripts/ci/ci-lanes.mjs', 'run', `${index}/${LANES}`, '0'.repeat(40), '--workers=1'],
        {
          encoding: 'utf8',
          env: {
            ...process.env,
            PATH: `${dir}:${process.env.PATH}`,
            BREADTH_PRODUCT: 'full',
            BREADTH_GRE: 'full',
            BREADTH_CATALOG: 'full',
            ...env,
          },
        },
      )
    const output = (suite) => `--output=test-results/journeys-${index}-${suite}`
    const failed = run({ CI_FAIL_OUTPUT: output(first) })
    assert.equal(failed.status, 1)
    for (const suite of [first, ...rest]) {
      assert.ok(failed.stdout.includes(output(suite)), suite)
    }
    assert.equal(run({}).status, 0)
    // The all-zero base is not in history: pr breadth widens to this lane's own files.
    const widened = run({ BREADTH_PRODUCT: 'pr', BREADTH_GRE: 'pr', BREADTH_CATALOG: 'pr' })
    assert.equal(widened.status, 0)
    assert.match(widened.stderr, /Full fallback/)
    for (const files of Object.values(plan.suites)) {
      for (const file of files) {
        if (file !== CURATED) {
          assert.ok(widened.stdout.includes(`${file}\n`), file)
        }
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('only a pull request running representative cases in every suite takes fewer lanes', () => {
  const pr = { product: 'pr', gre: 'pr', catalog: 'pr' }
  assert.equal(laneCount('pull_request', pr), PR_LANES)
  assert.equal(laneCount('pull_request', { ...pr, gre: 'full' }), LANES)
  assert.equal(laneCount('push', pr), LANES)
  assert.equal(laneCount('workflow_dispatch', pr), LANES)
  assert.equal(laneCount('pull_request', { product: '', gre: '', catalog: '' }), LANES)
  assert.deepEqual(laneMatrix(PR_LANES), [
    { lane: 'journeys-1', suite: 'journeys', shard: '1/3' },
    { lane: 'journeys-2', suite: 'journeys', shard: '2/3' },
    { lane: 'journeys-3', suite: 'journeys', shard: '3/3' },
  ])
  // Classify changes runs it before any install: a copy outside the checkout must still run.
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'lane-count-')))
  try {
    copyFileSync('scripts/ci/ci-lane-count.mjs', join(dir, 'ci-lane-count.mjs'))
    const result = spawnSync(
      'node',
      [join(dir, 'ci-lane-count.mjs'), 'pull_request', 'pr', 'pr', 'pr'],
      {
        encoding: 'utf8',
      },
    )
    assert.equal(result.status, 0, result.stderr)
    assert.equal(result.stdout, `lanes=${JSON.stringify(laneMatrix(PR_LANES))}\n`)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
