/**
 * Plays the same seeded browser game repeatedly on one browser and engine runtime and reports
 * start, game and memory figures.
 *
 * Usage: `bun run engine:bench [--runtime cheerpj|wasm|auto] [--browser chromium|firefox|webkit]
 * [--device iphone|ipad]
 * [--runs 3] [--seed 20261207] [--output path.json]`. Each run is a fresh browser profile; see
 * `e2e/engine/benchmark.bench.ts` for what one run measures.
 */
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { PLAYWRIGHT_CLI, playwrightEnv } from '../lib/playwright-env'
import {
  completedRun,
  requestedEngineBrowser,
  requestedEngineRuntime,
  type EngineBenchmarkRun,
} from '../lib/engine-qualification'

const { values } = parseArgs({
  args: Bun.argv.slice(2),
  options: {
    runtime: { type: 'string', default: 'auto' },
    browser: { type: 'string', default: 'chromium' },
    device: { type: 'string' },
    runs: { type: 'string', default: '3' },
    seed: { type: 'string', default: '20261207' },
    output: { type: 'string' },
  },
})
const env = {
  FORGE_WEB_ENGINE_RUNTIME: values.runtime,
  FORGE_WEB_ENGINE_BROWSER: values.browser,
  FORGE_WEB_ENGINE_DEVICE: values.device,
}
const runtime = requestedEngineRuntime(env) ?? 'auto'
const browser = requestedEngineBrowser(env)
const runs = Number(values.runs)
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new Error('--runs must be a positive integer')
}
const dir = mkdtempSync(join(tmpdir(), 'forge-web-engine-bench-'))
const output = resolve(values.output ?? join(dir, 'benchmark.json'))
mkdirSync(dirname(output), { recursive: true })

const proc = Bun.spawn({
  cmd: ['node', PLAYWRIGHT_CLI, 'test', `--repeat-each=${runs}`, '--workers=1'],
  cwd: `${import.meta.dir}/../..`,
  stdout: 'inherit',
  stderr: 'inherit',
  env: playwrightEnv('engine-bench', {
    ...env,
    FORGE_WEB_ENGINE_BENCH_SEED: values.seed,
    FORGE_WEB_ENGINE_BENCH_DIR: dir,
  }),
})
const exitCode = await proc.exited

const results = readdirSync(dir)
  .filter((file) => /^run-\d+\.json$/.test(file))
  .sort((a, b) => Number(a.match(/\d+/)![0]) - Number(b.match(/\d+/)![0]))
  .map((file) => JSON.parse(readFileSync(join(dir, file), 'utf8')) as EngineBenchmarkRun)

// A run that did not reach a result has a partial game and fingerprint; it counts as failed.
const completed = results.filter(completedRun)
const fingerprints = new Set(completed.map((run) => JSON.stringify(run.fingerprint)))
const report = {
  schemaVersion: 1,
  recordedAt: new Date().toISOString(),
  browser,
  device: values.device ?? null,
  requestedRuntime: runtime,
  seed: Number(values.seed),
  runs: results,
  sameGame: completed.length > 1 ? fingerprints.size === 1 : null,
  failedRuns: runs - completed.length,
}
writeFileSync(output, `${JSON.stringify(report, null, 2)}\n`)

const mb = (bytes: number | null) => (bytes == null ? 'n/a' : `${(bytes / 1_048_576).toFixed(1)}`)
const s = (ms: number) => (ms / 1000).toFixed(1)
console.log(
  `\nEngine benchmark: ${browser}${values.device ? ` as ${values.device}` : ''}, runtime ${runtime}, seed ${values.seed}`,
)
console.log(
  'run  runtime  cold s  warm s  game s  outcome  turns  gsId  frames  heap peak MB  heap after GC MB  fallbacks',
)
results.forEach((run, index) => {
  console.log(
    [
      String(index + 1).padEnd(4),
      String(run.runtime).padEnd(7),
      s(run.coldReadyMs).padStart(6),
      s(run.warmReadyMs).padStart(6),
      s(run.gameMs).padStart(6),
      run.outcome.padEnd(7),
      String(run.fingerprint.turns).padStart(5),
      String(run.fingerprint.gameStateId).padStart(5),
      String(run.fingerprint.frames).padStart(6),
      mb(run.workerHeapPeakBytes).padStart(12),
      mb(run.workerHeapAfterGcBytes).padStart(16),
      String(run.fallbacks.length).padStart(9),
    ].join('  '),
  )
})
if (report.sameGame === false) {
  console.log('Fingerprints differ: the runs did not play the same game.')
}
if (report.failedRuns > 0) {
  console.log(
    `${report.failedRuns} run(s) did not finish their match; see the Playwright output above.`,
  )
}
console.log(`JSON: ${output}`)
process.exit(exitCode)
