/**
 * Browser and engine runtime selection for engine qualification runs: the engine journeys,
 * the Browser Local checks and the benchmark read the same two environment variables.
 *
 * - `FORGE_WEB_ENGINE_BROWSER`: `chromium`, `firefox` or `webkit`. Unset, Browser Local and the
 *   benchmark use Playwright's Chromium, while the engine journeys keep running in Chrome
 *   (`engineProject` in `playwright.config.ts`).
 * - `FORGE_WEB_ENGINE_RUNTIME`: `cheerpj`, `wasm`, or `auto`/unset for the build's own choice.
 * - `FORGE_WEB_ENGINE_DEVICE` (engine journeys only; `engine:bench --device` sets it):
 *   `iphone` or `ipad` emulates that device (`engineDevice` in `playwright.config.ts`).
 *
 * A forced runtime goes through the product's device override, so a run exercises the same
 * selection path a tester's override does. Forcing a runtime the release does not ship fails
 * up front: the product would otherwise run CheerpJ silently and the run would prove nothing.
 */
import { existsSync, readFileSync } from 'node:fs'
import { chromium, firefox, webkit, type Browser } from '@playwright/test'
import {
  ENGINE_RUNTIME_STORAGE_KEY,
  type EngineRuntime,
} from '../../src/engine/worker/browser-runtime'

export const ENGINE_BROWSERS = ['chromium', 'firefox', 'webkit'] as const
export type EngineBrowser = (typeof ENGINE_BROWSERS)[number]

type Env = Record<string, string | undefined>

export function requestedEngineBrowser(env: Env = process.env): EngineBrowser {
  const value = env['FORGE_WEB_ENGINE_BROWSER'] || 'chromium'
  if (!(ENGINE_BROWSERS as readonly string[]).includes(value)) {
    throw new Error(`FORGE_WEB_ENGINE_BROWSER must be one of ${ENGINE_BROWSERS.join(', ')}`)
  }
  return value as EngineBrowser
}

/** The forced runtime, or null when the build chooses. */
export function requestedEngineRuntime(env: Env = process.env): EngineRuntime | null {
  const value = env['FORGE_WEB_ENGINE_RUNTIME'] || 'auto'
  if (value === 'auto') {
    return null
  }
  if (value !== 'cheerpj' && value !== 'wasm') {
    throw new Error('FORGE_WEB_ENGINE_RUNTIME must be cheerpj, wasm or auto')
  }
  return value
}

/** Suites that force their runtime per project, so a journey tagged `@own-runtime` can choose its own. */
const OWN_RUNTIME_SUITES = ['engine', 'engine-bench']

/**
 * The runtime the journey suites (product, gre, catalog) force in every page they open, also
 * after a test clears storage. Null for the engine suites and when nothing is forced.
 */
export function journeyEngineRuntime(env: Env = process.env): EngineRuntime | null {
  return OWN_RUNTIME_SUITES.includes(env['FORGE_WEB_PLAYWRIGHT_SUITE'] ?? '')
    ? null
    : requestedEngineRuntime(env)
}

/** Whether the release manifest at `releasePath` exists and has an entry for `runtime`. */
export function releaseShipsRuntime(releasePath: string, runtime: EngineRuntime): boolean {
  if (!existsSync(releasePath)) {
    return false
  }
  const release = JSON.parse(readFileSync(releasePath, 'utf8')) as {
    runtimes?: Partial<Record<EngineRuntime, unknown>>
  }
  return Boolean(release.runtimes?.[runtime])
}

/** Fails when `runtime` is forced but the release manifest at `releasePath` has no entry for it. */
export function assertEngineRuntimeShipped(
  releasePath: string,
  runtime: EngineRuntime | null,
): void {
  if (runtime !== 'wasm') {
    return
  }
  if (!existsSync(releasePath)) {
    throw new Error(`Forcing Wasm needs a built release at ${releasePath}`)
  }
  if (!releaseShipsRuntime(releasePath, 'wasm')) {
    throw new Error(
      `${releasePath} has no Wasm runtime entry; a forced Wasm run would silently use CheerpJ`,
    )
  }
}

/** Playwright storage state that sets the device override for each origin. */
export function engineRuntimeStorageState(origins: string | string[], runtime: EngineRuntime) {
  return {
    cookies: [],
    origins: [origins].flat().map((origin) => ({
      origin,
      localStorage: [{ name: ENGINE_RUNTIME_STORAGE_KEY, value: runtime }],
    })),
  }
}

/** Sets the device override in every page of `target` before the app reads it. */
export async function forceEngineRuntime(
  target: { addInitScript(script: { content: string }): Promise<void> },
  runtime: EngineRuntime | null,
): Promise<void> {
  if (runtime) {
    await target.addInitScript({
      content: `localStorage.setItem(${JSON.stringify(ENGINE_RUNTIME_STORAGE_KEY)}, ${JSON.stringify(runtime)})`,
    })
  }
}

/**
 * Launches the requested browser for a script that drives the built site from `distDir`. Every
 * context it opens, including those behind `browser.newPage()`, carries the forced runtime.
 */
export async function launchEngineBrowser(
  distDir = 'dist',
  env: Env = process.env,
): Promise<Browser> {
  const name = requestedEngineBrowser(env)
  const runtime = requestedEngineRuntime(env)
  assertEngineRuntimeShipped(`${distDir}/browser-engine/release.json`, runtime)
  const browser = await { chromium, firefox, webkit }[name].launch(
    name === 'chromium' ? { channel: 'chromium' } : {},
  )
  if (runtime) {
    const newContext = browser.newContext.bind(browser)
    browser.newContext = async (options) => {
      const context = await newContext(options)
      await forceEngineRuntime(context, runtime)
      return context
    }
  }
  return browser
}

/** One benchmark run, as `e2e/engine/benchmark.bench.ts` writes it and the benchmark command reads it. */
export type EngineBenchmarkRun = {
  browser: string
  browserVersion: string | null
  requestedRuntime: EngineRuntime | 'auto'
  runtime: string | null
  warmRuntime: string | null
  seed: number
  coldReadyMs: number
  warmReadyMs: number
  gameMs: number
  outcome: 'win' | 'loss' | 'draw' | 'budget' | 'interrupted' | 'failure'
  terminalMessage: string | null
  fingerprint: {
    turns: number | null
    gameStateId: number | null
    frames: number
    decisions: number
  }
  workerHeapPeakBytes: number | null
  workerHeapAfterGcBytes: number | null
  engineHeapUsedBytes: number | null
  fallbacks: Record<string, unknown>[]
}

/** Whether a run played its match to a result, so its figures describe a whole game. */
export function completedRun(run: Pick<EngineBenchmarkRun, 'outcome'>): boolean {
  return run.outcome === 'win' || run.outcome === 'loss' || run.outcome === 'draw'
}
