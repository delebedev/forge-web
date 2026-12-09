import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import { representatives, suites } from './ci-browser-selection.mjs'
import {
  CURATED,
  LANES,
  laneCommand,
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
  const plan = lanes()
  assert.equal(plan.length, LANES)
  const files = allFiles(plan)
  assert.deepEqual([...files].sort(), [...Object.values(suites).flat(), CURATED].sort())
  for (const [suite, specs] of Object.entries(suites)) {
    for (const lane of plan) {
      for (const file of lane.suites[suite] ?? []) {
        assert.ok(specs.includes(file), file)
      }
    }
  }
})

test('measured lanes stay within a short test of each other', () => {
  const seconds = measuredSeconds()
  const plan = lanes()
  const loads = plan.map((lane) => lane.seconds)
  // Every listed spec has a measurement; a new one counts 30 seconds until the next refresh.
  for (const file of allFiles(plan)) {
    assert.ok(file in seconds, `${file} unmeasured`)
  }
  assert.ok(Math.max(...loads) - Math.min(...loads) <= 30, loads.join(' '))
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
