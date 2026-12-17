// The runtime lanes of every full-scope Web CI run (docs/ci.md, "Runtime scheduling and cancellation"). Every spec of the
// product, GRE, catalog and engine suites, and the curated replays, is binned into LANES lanes by its
// measured seconds (journey-seconds.json), so each lane holds about the same test time.
import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

import { changedPaths, commands, selection, suites } from './ci-browser-selection.mjs'

import { LANES, PR_LANES } from './ci-lane-count.mjs'

export { LANES, PR_LANES, laneCount, laneMatrix } from './ci-lane-count.mjs'
const SECONDS_FILE = new URL('./journey-seconds.json', import.meta.url)
// Not a managed suite: its own config, no breadth, always run in full.
export const CURATED = 'e2e/product/curated-replays.config.ts'
// A spec with no measurement yet (new since the last refresh).
const UNMEASURED_SECONDS = 30

export function measuredSeconds() {
  return JSON.parse(readFileSync(SECONDS_FILE, 'utf8')).seconds
}

/**
 * Longest spec first, into the lightest lane that already runs its suite and stays within an even
 * share of the total; otherwise into the lightest lane. Keeping a suite's specs together keeps the
 * suite starts (a server, a Vite instance and a warm engine each) as few as the count shards had.
 */
export function lanes(count = LANES, seconds = measuredSeconds()) {
  const items = [
    ...Object.entries(suites).flatMap(([suite, files]) => files.map((file) => ({ suite, file }))),
    { suite: 'curated', file: CURATED },
  ].map((item) => ({ ...item, cost: seconds[item.file] ?? UNMEASURED_SECONDS }))
  items.sort((a, b) => b.cost - a.cost || a.file.localeCompare(b.file))
  const share = items.reduce((sum, item) => sum + item.cost, 0) / count
  const bins = Array.from({ length: count }, () => ({ seconds: 0, items: [] }))
  const lightest = (candidates) =>
    candidates.reduce((best, bin) => (bin.seconds < best.seconds ? bin : best), candidates[0])
  for (const item of items) {
    const together = bins.filter(
      (bin) =>
        bin.items.some(({ suite }) => suite === item.suite) && bin.seconds + item.cost <= share,
    )
    const bin = lightest(together.length ? together : bins)
    bin.seconds += item.cost
    bin.items.push(item)
  }
  return bins.map(({ seconds, items }) => ({
    seconds,
    suites: Object.fromEntries(
      ['product', 'gre', 'catalog', 'engine', 'curated']
        .map((suite) => [
          suite,
          items.filter((item) => item.suite === suite).map(({ file }) => file),
        ])
        .filter(([, files]) => files.length),
    ),
  }))
}

/**
 * The Playwright selectors one lane runs per suite. `breadths` maps product, gre and catalog to
 * `pr` or `full`; engine and the curated replays always run in full. A suite with nothing selected
 * in this lane is left out, never widened to the whole suite.
 */
export function lanePlan(lane, breadths, changed, read) {
  return Object.entries(lane.suites).flatMap(([suite, files]) => {
    const breadth = suite === 'engine' || suite === 'curated' ? 'full' : breadths[suite]
    let selectors = files
    if (breadth !== 'full') {
      let picked
      try {
        picked = selection(suite, breadth, changed, read)
      } catch (error) {
        // A stale representative or an unreadable changed spec widens this lane's suite to its own files.
        console.warn(`Full ${suite} fallback: ${error.message}`)
        picked = []
      }
      if (picked.length) {
        selectors = picked.filter((selector) => files.includes(selector.replace(/:\d+$/, '')))
      }
    }
    return selectors.length ? [{ suite, selectors }] : []
  })
}

export function laneCommand(name, { suite, selectors }, extra) {
  const output = `--output=test-results/${name}-${suite}`
  if (suite === 'curated') {
    return ['bun', 'x', 'playwright', 'test', '-c', CURATED, ...extra, output]
  }
  return ['bun', 'run', ...commands[suite], ...selectors, ...extra, output]
}

/** Seconds per spec file from Playwright JSON reports of a full run (each test's attempts summed). */
export function specSeconds(reports) {
  const seconds = {}
  const walk = (suite) => {
    for (const spec of suite.specs ?? []) {
      for (const test of spec.tests) {
        const file = `e2e/${spec.file}`
        const ms = test.results.reduce((sum, result) => sum + result.duration, 0)
        seconds[file] = (seconds[file] ?? 0) + ms / 1000
      }
    }
    for (const child of suite.suites ?? []) {
      walk(child)
    }
  }
  for (const report of reports) {
    for (const suite of report.suites) {
      walk(suite)
    }
  }
  return Object.fromEntries(Object.entries(seconds).map(([file, s]) => [file, Math.round(s)]))
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [mode, ...args] = process.argv.slice(2)
  if (mode === 'measure') {
    // `measure <source> <timings.json>...`: refresh the measured seconds from a full run's reports.
    const [source, ...files] = args
    const previous = JSON.parse(readFileSync(SECONDS_FILE, 'utf8'))
    const measured = specSeconds(files.map((file) => JSON.parse(readFileSync(file, 'utf8'))))
    const seconds = { ...previous.seconds, ...measured }
    const sorted = Object.fromEntries(
      Object.entries(seconds).sort(([a], [b]) => a.localeCompare(b)),
    )
    writeFileSync(SECONDS_FILE, `${JSON.stringify({ source, seconds: sorted }, null, 2)}\n`)
    process.exit(0)
  }
  if (mode !== 'run') {
    throw new Error(
      'usage: ci-lanes.mjs run <lane>/<count> <base sha> [playwright args] | measure <source> <timings.json>...',
    )
  }
  const [shard, base, ...extra] = args
  const [index, count] = shard.split('/').map(Number)
  if (![LANES, PR_LANES].includes(count) || !(index >= 1 && index <= count)) {
    throw new Error(`Unknown runtime lane ${shard}`)
  }
  const breadths = {
    product: process.env.BREADTH_PRODUCT,
    gre: process.env.BREADTH_GRE,
    catalog: process.env.BREADTH_CATALOG,
  }
  let changed = []
  if (Object.values(breadths).includes('pr')) {
    try {
      changed = changedPaths(base)
    } catch (error) {
      console.warn(`Full fallback: ${error.message}`)
      for (const suite of Object.keys(breadths)) {
        breadths[suite] = 'full'
      }
    }
  }
  const name = `journeys-${index}`
  let failed = false
  // Every suite runs even after one fails, so a lane reports all of its failures.
  for (const step of lanePlan(lanes(count)[index - 1], breadths, changed)) {
    const command = laneCommand(name, step, extra)
    console.log(`${name} ${step.suite}: ${command.join(' ')}`)
    const result = spawnSync(command[0], command.slice(1), { stdio: 'inherit', env: process.env })
    if (result.error) {
      throw result.error
    }
    failed ||= result.status !== 0
  }
  process.exit(failed ? 1 : 0)
}
