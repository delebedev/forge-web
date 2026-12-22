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
  WEBKIT_RESUME_SECONDS,
  laneCommand,
  laneCount,
  laneMatrix,
  lanes,
  measuredSeconds,
  selectedSpecs,
  specSeconds,
} from './ci-lanes.mjs'

// Each spec holds its representative cases, one per line.
const read = (file) =>
  Object.values(representatives)
    .flatMap((cases) => cases[file] ?? [])
    .map((title) => `test('${title}', async () => {})`)
    .join('\n')
const FULL = { product: 'full', gre: 'full', catalog: 'full' }
const PR = { product: 'pr', gre: 'pr', catalog: 'pr' }
const selectors = (plan) => plan.flatMap((lane) => lane.steps.flatMap((step) => step.selectors))
const loads = (plan) => plan.map((lane) => lane.seconds)
const spread = (plan) => Math.max(...loads(plan)) - Math.min(...loads(plan))

test('the lanes of a full run hold every journey spec and the curated replays exactly once', () => {
  const plan = lanes(LANES, selectedSpecs(FULL, []))
  assert.equal(plan.length, LANES)
  assert.deepEqual(selectors(plan).sort(), [...Object.values(suites).flat(), CURATED].sort())
  for (const { suite, selectors } of plan.flatMap((lane) => lane.steps)) {
    for (const file of selectors) {
      assert.ok(suite === 'curated' ? file === CURATED : suites[suite].includes(file), file)
    }
  }
})

test('full lanes stay within a short test of each other', () => {
  const plan = lanes(LANES, selectedSpecs(FULL, []))
  // A spec added since the last refresh counts 30 seconds, so it may tip one lane by that much.
  const { seconds } = measuredSeconds()
  const measured = selectors(plan).every((file) => file in seconds)
  assert.ok(spread(plan) <= (measured ? 30 : 60), loads(plan).join(' '))
  // Suites stay together: no more suite starts than the old count shards had (13 and the replays).
  const starts = plan.reduce((sum, lane) => sum + lane.steps.length, 0)
  assert.ok(starts <= 14, String(starts))
})

test('a representative pull request spreads its engine specs over balanced lanes', () => {
  const plan = lanes(PR_LANES, selectedSpecs(PR, [], read))
  const engine = plan.map((lane) => lane.steps.find((step) => step.suite === 'engine'))
  assert.ok(engine.every(Boolean), 'every lane runs engine specs')
  assert.deepEqual(engine.flatMap((step) => step.selectors).sort(), [...suites.engine].sort())
  assert.ok(spread(plan) <= 60, loads(plan).join(' '))
  // A lane pays about a minute of setup, so this keeps it within nine minutes.
  assert.ok(Math.max(...loads(plan)) <= 450, loads(plan).join(' '))
  // The first lane's load counts its WebKit check.
  const total = selectedSpecs(PR, [], read).reduce((sum, { cost }) => sum + cost, 0)
  assert.equal(
    loads(plan).reduce((sum, s) => sum + s, 0),
    total + WEBKIT_RESUME_SECONDS,
  )
})

test('gre-phone-layout and gre-priority never share a lane', () => {
  const apart = ['e2e/match/gre-phone-layout.spec.ts', 'e2e/match/gre-priority.spec.ts']
  // At pr breadth both run only when changed.
  for (const [count, specs] of [
    [LANES, selectedSpecs(FULL, [])],
    [PR_LANES, selectedSpecs(PR, apart, read)],
  ]) {
    const everything = specs.flatMap((item) => item.selectors).sort()
    // Whatever the next refresh measures: today's seconds, and seconds that draw the two together.
    const drawn = specs.map((item) => ({ ...item, cost: apart.includes(item.file) ? 1 : 1000 }))
    for (const items of [specs, drawn]) {
      const plan = lanes(count, items)
      assert.deepEqual(selectors(plan).sort(), everything)
      const holding = plan.filter((lane) =>
        lane.steps.some((step) => step.selectors.some((file) => apart.includes(file))),
      )
      assert.equal(holding.length, 2, `${count} lanes`)
    }
  }
})

test('an unmeasured spec still lands in exactly one lane', () => {
  const plan = lanes(LANES, selectedSpecs(FULL, [], read, { seconds: {}, representatives: {} }))
  assert.equal(selectors(plan).length, Object.values(suites).flat().length + 1)
})

test('pr breadth selects representative cases and whole changed specs, engine always in full', () => {
  const measured = {
    seconds: { 'e2e/product/draft.spec.ts': 90, 'e2e/product/decks.spec.ts': 60 },
    representatives: { 'e2e/product/decks.spec.ts': 20 },
  }
  const specs = selectedSpecs(PR, ['e2e/product/draft.spec.ts'], read, measured)
  const of = (file) => specs.find((item) => item.file === file)
  assert.deepEqual(of('e2e/product/draft.spec.ts'), {
    suite: 'product',
    file: 'e2e/product/draft.spec.ts',
    selectors: ['e2e/product/draft.spec.ts'],
    cost: 90,
  })
  assert.deepEqual(of('e2e/product/decks.spec.ts').selectors, ['e2e/product/decks.spec.ts:1'])
  assert.equal(of('e2e/product/decks.spec.ts').cost, 20)
  // Not selected at pr breadth, so in no lane.
  assert.equal(of('e2e/match/gre-sounds.spec.ts'), undefined)
  assert.deepEqual(
    specs.filter(({ suite }) => suite === 'engine').flatMap((item) => item.selectors),
    suites.engine,
  )
  // A changed representative spec runs whole, at its whole cost.
  const changed = selectedSpecs(PR, ['e2e/product/decks.spec.ts'], read, measured)
  const decks = changed.filter(({ file }) => file === 'e2e/product/decks.spec.ts')
  assert.deepEqual(
    decks.map(({ selectors, cost }) => [selectors, cost]),
    [[['e2e/product/decks.spec.ts'], 60]],
  )
  // A stale representative widens each suite to all of its files.
  const stale = selectedSpecs(PR, [], () => 'nothing here')
  assert.deepEqual(stale, selectedSpecs(FULL, []))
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
  assert.deepEqual(specSeconds([report]), {
    seconds: { 'e2e/match/a.spec.ts': 3 },
    representatives: {},
  })
  // Representative cases are also summed on their own: a template title matches its generated cases.
  const cost = 'e2e/match/gre-cost-choice.spec.ts'
  const spec = (title, duration) => ({
    file: cost.slice('e2e/'.length),
    title,
    tests: [{ results: [{ duration }] }],
  })
  const specs = [
    spec('additional cost: discard', 9000),
    spec('additional cost: life', 11000),
    spec('kicker', 5000),
  ]
  assert.deepEqual(specSeconds([{ suites: [{ specs }] }]), {
    seconds: { [cost]: 25 },
    representatives: { [cost]: 20 },
  })
  assert.match(JSON.parse(readFileSync('tools/ci/journey-seconds.json', 'utf8')).source, /full/)
})

test('a lane runs every suite after one fails, fails at the end and widens on missing history', () => {
  const full = lanes(LANES, selectedSpecs(FULL, []))
  const index = full.findIndex((lane) => lane.steps.length >= 2) + 1
  assert.ok(index > 0)
  const { steps } = full[index - 1]
  const [first, ...rest] = steps.map(({ suite }) => suite)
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
        ['tools/ci/ci-lanes.mjs', 'run', `${index}/${LANES}`, '0'.repeat(40), '--workers=1'],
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
    for (const { selectors } of steps) {
      for (const file of selectors) {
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
  assert.equal(laneCount('pull_request', PR), PR_LANES)
  assert.equal(laneCount('pull_request', { ...PR, gre: 'full' }), LANES)
  assert.equal(laneCount('push', PR), LANES)
  assert.equal(laneCount('workflow_dispatch', PR), LANES)
  assert.equal(laneCount('pull_request', { product: '', gre: '', catalog: '' }), LANES)
  assert.deepEqual(laneMatrix(PR_LANES), [
    { lane: 'journeys-1', suite: 'journeys', shard: '1/3' },
    { lane: 'journeys-2', suite: 'journeys', shard: '2/3' },
    { lane: 'journeys-3', suite: 'journeys', shard: '3/3' },
  ])
  // Classify changes runs it before any install: a copy outside the checkout must still run.
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'lane-count-')))
  try {
    copyFileSync('tools/ci/ci-lane-count.mjs', join(dir, 'ci-lane-count.mjs'))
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
