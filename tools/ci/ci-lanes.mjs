// The runtime lanes of every full-scope Web CI run (docs/ci.md, "Runtime scheduling and cancellation").
// What the run selects from the product, GRE, catalog and engine suites, and the curated replays, is
// binned by measured seconds (journey-seconds.json), so each lane holds about the same test time.
import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

import {
  changedPaths,
  commands,
  representatives,
  selection,
  suites,
} from './ci-browser-selection.mjs'

import { LANES, PR_LANES } from './ci-lane-count.mjs'

export { LANES, PR_LANES, laneCount, laneMatrix } from './ci-lane-count.mjs'
const SECONDS_FILE = new URL('./journey-seconds.json', import.meta.url)
// Not a managed suite: its own config, no breadth, always run in full.
export const CURATED = 'e2e/product/curated-replays.config.ts'
// A spec with no measurement yet (new since the last refresh).
const UNMEASURED_SECONDS = 30
// The first lane also installs WebKit and resumes a match in it (web-ci.yml).
export const WEBKIT_RESUME_SECONDS = 130

// Run together in one browser, the match page has frozen in gre-priority. The cause is under
// investigation; remove this rule when it is fixed.
const APART = ['e2e/match/gre-phone-layout.spec.ts', 'e2e/match/gre-priority.spec.ts']

export function measuredSeconds() {
  return JSON.parse(readFileSync(SECONDS_FILE, 'utf8'))
}

/**
 * What a run executes: one item per spec file, with its Playwright selectors and its cost in
 * seconds. `breadths` maps product, gre and catalog to `pr` or `full`; engine and the curated
 * replays always run in full. At `pr` a file runs its representative cases, or whole when changed.
 */
export function selectedSpecs(breadths, changed, read, measured = measuredSeconds()) {
  const whole = (suite, file) => ({
    suite,
    file,
    selectors: [file],
    cost: measured.seconds[file] ?? UNMEASURED_SECONDS,
  })
  const items = Object.entries(suites).flatMap(([suite, files]) => {
    if (suite === 'engine' || breadths[suite] === 'full') {
      return files.map((file) => whole(suite, file))
    }
    let picked
    try {
      picked = selection(suite, breadths[suite], changed, read)
    } catch (error) {
      // A stale representative or an unreadable changed spec widens the suite to all of its files.
      console.warn(`Full ${suite} fallback: ${error.message}`)
      return files.map((file) => whole(suite, file))
    }
    const byFile = Map.groupBy(picked, (selector) => selector.replace(/:\d+$/, ''))
    return [...byFile].map(([file, selectors]) =>
      selectors.includes(file)
        ? whole(suite, file)
        : {
            suite,
            file,
            selectors,
            cost: measured.representatives[file] ?? UNMEASURED_SECONDS,
          },
    )
  })
  return [...items, whole('curated', CURATED)]
}

/**
 * Longest item first, into the lightest lane that already runs its suite and stays within an even
 * share of the total; otherwise into the lightest lane. Keeping a suite together saves suite starts
 * (a server, a Vite instance and a warm engine each). The two APART files never share a lane. Every
 * lane's job computes the same plan from the same commit, so together the lanes run each item once.
 */
export function lanes(count, items) {
  const sorted = items.toSorted((a, b) => b.cost - a.cost || a.file.localeCompare(b.file))
  const bins = Array.from({ length: count }, (_, i) => ({
    seconds: i === 0 ? WEBKIT_RESUME_SECONDS : 0,
    items: [],
  }))
  const share = items.reduce((sum, item) => sum + item.cost, WEBKIT_RESUME_SECONDS) / count
  const lightest = (candidates) =>
    candidates.reduce((best, bin) => (bin.seconds < best.seconds ? bin : best), candidates[0])
  for (const item of sorted) {
    const open = APART.includes(item.file)
      ? bins.filter((bin) => !bin.items.some(({ file }) => APART.includes(file)))
      : bins
    const together = open.filter(
      (bin) =>
        bin.items.some(({ suite }) => suite === item.suite) && bin.seconds + item.cost <= share,
    )
    const bin = lightest(together.length ? together : open)
    bin.seconds += item.cost
    bin.items.push(item)
  }
  return bins.map(({ seconds, items }) => ({
    seconds,
    steps: ['product', 'gre', 'catalog', 'engine', 'curated']
      .map((suite) => ({
        suite,
        selectors: items
          .filter((item) => item.suite === suite)
          .flatMap(({ selectors }) => selectors),
      }))
      .filter(({ selectors }) => selectors.length),
  }))
}

export function laneCommand(name, { suite, selectors }, extra) {
  const output = `--output=test-results/${name}-${suite}`
  if (suite === 'curated') {
    return ['bun', 'x', 'playwright', 'test', '-c', CURATED, ...extra, output]
  }
  return ['bun', 'run', ...commands[suite], ...selectors, ...extra, output]
}

/**
 * Seconds per spec file, and per file's representative cases, from Playwright JSON reports of a
 * full run (each test's attempts summed).
 */
export function specSeconds(reports) {
  const seconds = {}
  const chosen = {}
  const titles = Object.assign({}, ...Object.values(representatives))
  const add = (totals, file, ms) => {
    totals[file] = (totals[file] ?? 0) + ms / 1000
  }
  const walk = (suite) => {
    for (const spec of suite.specs ?? []) {
      const file = `e2e/${spec.file}`
      const ms = spec.tests
        .flatMap((test) => test.results)
        .reduce((sum, result) => sum + result.duration, 0)
      add(seconds, file, ms)
      if (titles[file]?.some((title) => spec.title.includes(title))) {
        add(chosen, file, ms)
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
  const rounded = (totals) =>
    Object.fromEntries(Object.entries(totals).map(([file, s]) => [file, Math.round(s)]))
  return { seconds: rounded(seconds), representatives: rounded(chosen) }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [mode, ...args] = process.argv.slice(2)
  if (mode === 'measure') {
    // `measure <source> <timings.json>...`: refresh the measured seconds from a full run's reports.
    const [source, ...files] = args
    const previous = JSON.parse(readFileSync(SECONDS_FILE, 'utf8'))
    const measured = specSeconds(files.map((file) => JSON.parse(readFileSync(file, 'utf8'))))
    const merged = (key) =>
      Object.fromEntries(
        Object.entries({ ...previous[key], ...measured[key] }).sort(([a], [b]) =>
          a.localeCompare(b),
        ),
      )
    const next = {
      source,
      seconds: merged('seconds'),
      representatives: merged('representatives'),
    }
    writeFileSync(SECONDS_FILE, `${JSON.stringify(next, null, 2)}\n`)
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
  for (const step of lanes(count, selectedSpecs(breadths, changed))[index - 1].steps) {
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
