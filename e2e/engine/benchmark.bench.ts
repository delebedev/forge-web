/**
 * One benchmark run: a fresh browser profile plays the same seeded Constructed mirror match from
 * the lobby to its result, then a second tab in the same profile starts the match again to time
 * a warm start. `scripts/dev/engine-benchmark.ts` runs this repeatedly and aggregates the results.
 *
 * The copilot picks every decision for the player, so a run needs no person. Equal turn, game
 * state and frame counts across runs show that the runs played the same game.
 */
import { expect, test, type Page } from '@playwright/test'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { driveMatch } from '../../tools/browser-driver/runner.ts'
import type { CopilotProposal } from '../../tools/browser-driver/types.ts'
import { completedRun, type EngineBenchmarkRun } from '../../scripts/lib/engine-browser'
import { WorkerHeapProbe } from '../support/worker-heap'

declare global {
  interface Window {
    __benchFrames: number
    __benchEvents: Record<string, number>
  }
}

const SEED = Number(process.env['FORGE_WEB_ENGINE_BENCH_SEED'] || 20_261_207)
const GAME_BUDGET_MS = 1_200_000
const began = performance.now()
const step = (name: string) =>
  console.log(`[bench +${((performance.now() - began) / 1000).toFixed(1)}s] ${name}`)

/**
 * Counts the engine's GRE frames, notes when each worker event first arrives, and drops analytics
 * events instead of sending them.
 */
function instrument() {
  window.__benchFrames = 0
  window.__benchEvents = {}
  const umami = { track: () => undefined, identify: () => undefined }
  Object.defineProperty(window, 'umami', { configurable: false, get: () => umami, set: () => {} })
  const NativeWorker = window.Worker
  window.Worker = class extends NativeWorker {
    constructor(url: string | URL, options?: WorkerOptions) {
      super(url, options)
      this.addEventListener('message', (event: MessageEvent<{ event?: string }>) => {
        const name = event.data?.event
        if (name === 'frame') {
          window.__benchFrames += 1
        } else if (name && !(name in window.__benchEvents)) {
          window.__benchEvents[name] = performance.now()
        }
      })
    }
  }
}

async function authenticate(page: Page): Promise<void> {
  const email = `engine-benchmark-${Date.now()}@example.test`
  await page.request.post('/api/auth/request-code', { data: { email } })
  const response = await page.request.post('/api/auth/verify', {
    data: { email, code: '123456' },
  })
  expect(response.ok()).toBe(true)
}

/** Opens the lobby with the benchmark's seed and opponent, starts, and times the board. */
async function startMatch(page: Page): Promise<number> {
  await page.goto(`/play/game?traffic=smoke&seed=${SEED}`)
  const constructed = page.getByRole('button', { name: 'Constructed', exact: true })
  if ((await constructed.getAttribute('aria-pressed')) !== 'true') {
    await constructed.click()
  }
  await page.getByRole('combobox', { name: 'Opponent', exact: true }).selectOption('mirror')
  const start = page.getByRole('button', { name: 'Start game', exact: true })
  await expect(start).toBeEnabled()
  const clicked = performance.now()
  await start.click()
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const state = window.__greState?.()
          return Boolean(state?.connected && (state.hand.length > 0 || state.gameOver))
        }),
      { timeout: 300_000, intervals: [100] },
    )
    .toBe(true)
  return Math.round(performance.now() - clicked)
}

async function engineDiagnostics(page: Page) {
  return (await page.evaluate(() => window.__greBrowserDiagnostics()).catch(() => null)) as {
    worker?: { runtime?: string }
    memory?: { heapUsed?: number }
  } | null
}

// The dev server transforms modules on first request; one unmeasured match keeps that out of
// the first run's cold start. Its profile is discarded, so every measured run starts cold.
test.beforeAll(async ({ browser }) => {
  const context = await browser.newContext()
  const page = await context.newPage()
  await authenticate(page)
  await startMatch(page)
  await page.evaluate(() => window.__greAct('concede')).catch(() => undefined)
  await context.close()
})

test('engine benchmark', async ({ page, context, browserName }, info) => {
  await context.addInitScript(instrument)
  await context.route(/^https:\/\/a\.forgeweb\.app\//, (route) => route.abort())
  await authenticate(page)
  // Sampled often enough to see the catalog install, which takes about a second.
  const heap = await WorkerHeapProbe.start(page, /engine(?:-wasm)?-worker\.js/, 100)

  step('cold start')
  const coldReadyMs = await startMatch(page)
  const workerHeapStartupPeak = heap?.attached ? (await heap.sample(), heap.peakBytes) : null
  step('playing')
  const coldDiagnostics = await engineDiagnostics(page)
  // The catalog's download and install in the worker: from its first request to `initialized`,
  // and when each step after the request ended.
  const catalogStages = await page.evaluate(() => {
    const start = window.__benchEvents['catalog-download-start']
    const steps = [
      'catalog-assets-ready',
      'resources-installed',
      'card-database-ready',
      'initialized',
    ]
    return Object.fromEntries(
      steps.map((step) => {
        const at = window.__benchEvents[step]
        return [step, start == null || at == null ? null : Math.round(at - start)]
      }),
    )
  })
  const catalogMs = catalogStages['initialized'] ?? null
  const gameStarted = performance.now()
  const played = await driveMatch(page, {
    maxActions: 2_000,
    timeoutMs: GAME_BUDGET_MS,
    progressTimeoutMs: 180_000,
    stallLimit: 8,
    getAdvice: () => page.evaluate(() => window.__greBrowserAdvice()) as Promise<CopilotProposal>,
  })
  const gameMs = Math.round(performance.now() - gameStarted)
  step('game over')
  const frames = await page.evaluate(() => window.__benchFrames)
  const engineHeap = (await engineDiagnostics(page))?.memory?.heapUsed ?? null
  const workerHeapPeak = heap?.attached ? (await heap.sample(), heap.peakBytes) : null
  const workerHeapAfterGc = heap?.attached ? await heap.afterGc() : null
  await heap?.stop()

  step('warm start')
  const warm = await context.newPage()
  const warmReadyMs = await startMatch(warm)
  const warmDiagnostics = await engineDiagnostics(warm)
  await warm.evaluate(() => window.__greAct('concede')).catch(() => undefined)

  step('done')
  const result: EngineBenchmarkRun = {
    browser: browserName,
    browserVersion: context.browser()?.version() ?? null,
    runtime: coldDiagnostics?.worker?.runtime ?? null,
    warmRuntime: warmDiagnostics?.worker?.runtime ?? null,
    seed: SEED,
    coldReadyMs,
    catalogMs,
    catalogStages,
    warmReadyMs,
    gameMs,
    outcome: played.terminal.kind,
    terminalMessage: played.terminal.message ?? null,
    fingerprint: {
      turns: played.finalState?.turn ?? null,
      gameStateId: played.finalState?.gsId ?? null,
      frames,
      decisions: played.decisions.length,
    },
    workerHeapStartupPeakBytes: workerHeapStartupPeak,
    workerHeapPeakBytes: workerHeapPeak,
    workerHeapAfterGcBytes: workerHeapAfterGc,
    engineHeapUsedBytes: engineHeap,
  }
  const outputDir = process.env['FORGE_WEB_ENGINE_BENCH_DIR'] ?? info.outputDir
  mkdirSync(outputDir, { recursive: true })
  writeFileSync(
    join(outputDir, `run-${info.repeatEachIndex + 1}.json`),
    `${JSON.stringify(result, null, 2)}\n`,
  )
  expect(completedRun(result), played.terminal.message).toBe(true)
})
