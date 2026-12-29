/**
 * Browser selection for engine runs. CI runs Chromium; locally the engine journeys, the transport suite,
 * the Browser Local checks and the benchmark run in any browser through the same environment variables.
 *
 * - `FORGE_WEB_ENGINE_BROWSER`: `chromium`, `firefox` or `webkit`. Unset, the transport suite,
 *   Browser Local and the benchmark use Playwright's Chromium, while the engine journeys keep running in Chrome
 *   (`engineProject` in `playwright.config.ts`).
 * - `FORGE_WEB_ENGINE_DEVICE` (engine journeys only; `engine:bench --device` sets it):
 *   `iphone`, `ipad` or `android` emulates that device (`engineDevice` in `playwright.config.ts`).
 *
 * Every run but the transport suite needs a release with the Wasm engine; without one it fails up front, since every page
 * would show its engine missing and the run would prove nothing.
 */
import { existsSync, readFileSync } from 'node:fs'
import { chromium, firefox, webkit, type Browser } from '@playwright/test'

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

/** Whether the release manifest at `releasePath` exists and has a Wasm entry. */
export function releaseShipsWasm(releasePath: string): boolean {
  if (!existsSync(releasePath)) {
    return false
  }
  const release = JSON.parse(readFileSync(releasePath, 'utf8')) as {
    runtimes?: { wasm?: unknown }
  }
  return Boolean(release.runtimes?.wasm)
}

/** Fails when the release manifest at `releasePath` is missing or has no Wasm entry. */
export function assertReleaseShipsWasm(releasePath: string): void {
  if (!existsSync(releasePath)) {
    throw new Error(`Engine runs need a built release at ${releasePath}`)
  }
  if (!releaseShipsWasm(releasePath)) {
    throw new Error(`${releasePath} has no Wasm runtime entry; build it with bun run engine:wasm`)
  }
}

/** Launches the requested browser for a script that drives the built site from `distDir`. */
export async function launchEngineBrowser(
  distDir = 'dist',
  env: Env = process.env,
): Promise<Browser> {
  const name = requestedEngineBrowser(env)
  assertReleaseShipsWasm(`${distDir}/browser-engine/release.json`)
  return { chromium, firefox, webkit }[name].launch(
    name === 'chromium' ? { channel: 'chromium' } : {},
  )
}

/** One benchmark run, as `e2e/engine/benchmark.bench.ts` writes it and the benchmark command reads it. */
export type EngineBenchmarkRun = {
  browser: string
  browserVersion: string | null
  seed: number
  coldReadyMs: number
  /** Cold start's catalog download and install, `catalog-download-start` to `initialized`. */
  catalogMs: number | null
  /** When each catalog step ended, in ms after `catalog-download-start`. */
  catalogStages: Record<string, number | null>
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
  /** The worker heap's peak up to the first match: module load and catalog install. */
  workerHeapStartupPeakBytes: number | null
  workerHeapPeakBytes: number | null
  workerHeapAfterGcBytes: number | null
  engineHeapUsedBytes: number | null
}

/** Whether a run played its match to a result, so its figures describe a whole game. */
export function completedRun(run: Pick<EngineBenchmarkRun, 'outcome'>): boolean {
  return run.outcome === 'win' || run.outcome === 'loss' || run.outcome === 'draw'
}
