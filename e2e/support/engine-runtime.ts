/**
 * Which runtime an engine journey ran on. A Wasm start that fails falls back to CheerpJ without
 * an error, so a journey would pass on CheerpJ while Wasm was broken. `guardEngineRuntime` fails
 * such a journey; journeys that choose their runtime or provoke the fallback opt out with the
 * `OWN_RUNTIME` tag.
 */
import type { Page, TestType } from '@playwright/test'
import { releaseShipsRuntime, requestedEngineRuntime } from '../../scripts/lib/engine-qualification'
import {
  ENGINE_WASM_SHARE,
  ENGINE_RUNTIME_STORAGE_KEY,
  type EngineRuntime,
} from '../../src/engine/worker/browser-runtime'
import { CHEERPJ_WORKER, WASM_WORKER } from './engine-worker'

/** Tag for a journey that forces its own runtime or makes the engine fall back on purpose. */
export const OWN_RUNTIME = '@own-runtime'

/** Whether the release the suite serves has a Wasm entry. */
export function releaseShipsWasm(): boolean {
  return releaseShipsRuntime('public/browser-engine/release.json', 'wasm')
}

/**
 * The runtime every engine worker of a journey must run: the forced one; CheerpJ on an emulated
 * phone or tablet (`FORGE_WEB_ENGINE_DEVICE`), which the build keeps on CheerpJ; or Wasm when the
 * build runs it for every desktop browser and the release ships it. Null when either may run.
 */
export function expectedEngineRuntime(): EngineRuntime | null {
  const forced = requestedEngineRuntime()
  if (forced) {
    return forced
  }
  if (process.env['FORGE_WEB_ENGINE_DEVICE']) {
    return 'cheerpj'
  }
  return ENGINE_WASM_SHARE === 100 && releaseShipsWasm() ? 'wasm' : null
}

/** Fails when any of a page's worker URLs belongs to the runtime other than `expected`. */
export function assertEngineWorkers(expected: EngineRuntime, urls: string[]): void {
  const other = expected === 'wasm' ? CHEERPJ_WORKER : WASM_WORKER
  const wrong = urls.filter((url) => other.test(url))
  if (wrong.length > 0) {
    throw new Error(
      `Expected only ${expected} engine workers, but the page also started ${wrong.join(', ')}` +
        (expected === 'wasm' ? '; the Wasm start fell back to CheerpJ' : ''),
    )
  }
}

/** Fails every journey of the calling file whose engine workers were not the expected runtime's. */
export function guardEngineRuntime(test: TestType<{ page: Page }, object>): void {
  const workers = new WeakMap<Page, string[]>()
  test.beforeEach(({ page }) => {
    const urls: string[] = []
    workers.set(page, urls)
    page.on('worker', (worker) => urls.push(worker.url()))
  })
  test.afterEach(({ page }, info) => {
    const expected = expectedEngineRuntime()
    if (!expected || info.tags.includes(OWN_RUNTIME) || info.status === 'skipped') {
      return
    }
    assertEngineWorkers(expected, workers.get(page) ?? [])
  })
}

/** Runs the build's own runtime choice in this page, whatever the suite forces. */
export async function useDefaultEngineRuntime(page: Page): Promise<void> {
  await page.addInitScript((key) => {
    localStorage.removeItem(key)
    sessionStorage.removeItem(key)
  }, ENGINE_RUNTIME_STORAGE_KEY)
}

/** Keeps the page's analytics events in `window.__engineEvents` instead of sending them. */
export async function recordAnalytics(page: Page): Promise<() => Promise<string[]>> {
  await page.addInitScript(() => {
    const events: string[] = []
    Object.assign(window, { __engineEvents: events })
    const umami = { track: (name: string) => void events.push(name), identify: () => undefined }
    Object.defineProperty(window, 'umami', { configurable: false, get: () => umami, set: () => {} })
  })
  return () =>
    page.evaluate(() => (window as unknown as { __engineEvents: string[] }).__engineEvents)
}
