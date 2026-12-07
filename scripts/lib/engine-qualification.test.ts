import { afterEach, expect, it } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ENGINE_RUNTIME_STORAGE_KEY } from '../../src/engine/worker/browser-runtime'
import {
  assertEngineRuntimeShipped,
  completedRun,
  engineRuntimeStorageState,
  journeyEngineRuntime,
  requestedEngineBrowser,
  requestedEngineRuntime,
} from './engine-qualification'

const dirs: string[] = []
afterEach(() => dirs.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true })))

function release(manifest: unknown): string {
  const dir = mkdtempSync(join(tmpdir(), 'engine-qualification-'))
  dirs.push(dir)
  const path = join(dir, 'release.json')
  writeFileSync(path, JSON.stringify(manifest))
  return path
}

it('reads the browser and runtime switches and rejects unknown values', () => {
  expect(requestedEngineBrowser({})).toBe('chromium')
  expect(requestedEngineBrowser({ FORGE_WEB_ENGINE_BROWSER: 'webkit' })).toBe('webkit')
  expect(() => requestedEngineBrowser({ FORGE_WEB_ENGINE_BROWSER: 'safari' })).toThrow()
  expect(requestedEngineRuntime({})).toBeNull()
  expect(requestedEngineRuntime({ FORGE_WEB_ENGINE_RUNTIME: 'auto' })).toBeNull()
  expect(requestedEngineRuntime({ FORGE_WEB_ENGINE_RUNTIME: 'wasm' })).toBe('wasm')
  expect(() => requestedEngineRuntime({ FORGE_WEB_ENGINE_RUNTIME: 'jvm' })).toThrow()
})

it('refuses a forced Wasm run unless the release ships a Wasm entry', () => {
  const cheerpjOnly = release({ runtimes: { cheerpj: { worker: 'web/engine-worker.js' } } })
  const withWasm = release({ runtimes: { wasm: { worker: 'web/engine-wasm-worker.js' } } })

  expect(() => assertEngineRuntimeShipped('/missing/release.json', 'wasm')).toThrow(/built release/)
  expect(() => assertEngineRuntimeShipped(cheerpjOnly, 'wasm')).toThrow(/no Wasm runtime entry/)
  expect(() => assertEngineRuntimeShipped(withWasm, 'wasm')).not.toThrow()
  expect(() => assertEngineRuntimeShipped('/missing/release.json', 'cheerpj')).not.toThrow()
  expect(() => assertEngineRuntimeShipped('/missing/release.json', null)).not.toThrow()
})

it('forces the runtime through the product device override for the app origin', () => {
  expect(engineRuntimeStorageState('http://127.0.0.1:15183', 'cheerpj')).toEqual({
    cookies: [],
    origins: [
      {
        origin: 'http://127.0.0.1:15183',
        localStorage: [{ name: ENGINE_RUNTIME_STORAGE_KEY, value: 'cheerpj' }],
      },
    ],
  })
})

it('forces the runtime for both origins of a suite that serves a built frontend', () => {
  const state = engineRuntimeStorageState(['http://127.0.0.1:1', 'http://127.0.0.1:2'], 'wasm')
  expect(state.origins.map((origin) => origin.origin)).toEqual([
    'http://127.0.0.1:1',
    'http://127.0.0.1:2',
  ])
})

it('forces the runtime in every journey suite page but leaves the engine suites to their projects', () => {
  const wasm = { FORGE_WEB_ENGINE_RUNTIME: 'wasm' }
  for (const suite of ['gre', 'product', 'forge-catalog']) {
    expect(journeyEngineRuntime({ ...wasm, FORGE_WEB_PLAYWRIGHT_SUITE: suite })).toBe('wasm')
  }
  for (const suite of ['engine', 'engine-bench']) {
    expect(journeyEngineRuntime({ ...wasm, FORGE_WEB_PLAYWRIGHT_SUITE: suite })).toBeNull()
  }
  expect(journeyEngineRuntime({ FORGE_WEB_PLAYWRIGHT_SUITE: 'gre' })).toBeNull()
})

it('counts only a run that reached a result as complete', () => {
  expect(['win', 'loss', 'draw'].every((outcome) => completedRun({ outcome } as never))).toBe(true)
  expect(completedRun({ outcome: 'failure' })).toBe(false)
  expect(completedRun({ outcome: 'budget' })).toBe(false)
})
