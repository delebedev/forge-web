/**
 * Which runtime an engine journey ran on. A Wasm start that fails falls back to CheerpJ without
 * an error, so a journey would pass on CheerpJ while Wasm was broken. `guardEngineRuntime` fails
 * such a journey; journeys that choose their runtime or provoke the fallback opt out with the
 * `OWN_RUNTIME` tag, or an annotation of that type when only some runs of a test do.
 */
import { existsSync, readFileSync } from 'node:fs'
import type { Page, TestType } from '@playwright/test'
import { requestedEngineRuntime } from '../../scripts/lib/engine-qualification'
import {
  DEFAULT_ENGINE_RUNTIME,
  ENGINE_RUNTIME_STORAGE_KEY,
  type EngineRuntime,
} from '../../src/engine/worker/browser-runtime'

/** Tag for a journey that forces its own runtime or makes the engine fall back on purpose. */
export const OWN_RUNTIME = '@own-runtime'

const CHEERPJ_WORKER = /\/engine-worker\.js(?:$|\?)/
const WASM_WORKER = /\/engine-wasm-worker\.js(?:$|\?)/

/** Whether the release the suite serves has a Wasm entry. */
export function releaseShipsWasm(path = 'public/browser-engine/release.json'): boolean {
  if (!existsSync(path)) {
    return false
  }
  const release = JSON.parse(readFileSync(path, 'utf8')) as { runtimes?: { wasm?: unknown } }
  return Boolean(release.runtimes?.wasm)
}

/**
 * The runtime every engine worker of a journey must run: the forced one, or Wasm when the build
 * defaults to it and the release ships it. Null when either may run.
 */
export function expectedEngineRuntime(): EngineRuntime | null {
  const forced = requestedEngineRuntime()
  if (forced) {
    return forced
  }
  return DEFAULT_ENGINE_RUNTIME === 'wasm' && releaseShipsWasm() ? 'wasm' : null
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
    const owns =
      info.tags.includes(OWN_RUNTIME) ||
      info.annotations.some((annotation) => annotation.type === OWN_RUNTIME)
    if (!expected || owns || info.status === 'skipped') {
      return
    }
    const other = expected === 'wasm' ? CHEERPJ_WORKER : WASM_WORKER
    const wrong = (workers.get(page) ?? []).filter((url) => other.test(url))
    if (wrong.length > 0) {
      throw new Error(
        `Expected only ${expected} engine workers, but the page also started ${wrong.join(', ')}` +
          (expected === 'wasm' ? '; the Wasm start fell back to CheerpJ' : ''),
      )
    }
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
