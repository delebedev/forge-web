import { afterEach, expect, it } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  assertReleaseShipsWasm,
  completedRun,
  requestedEngineBrowser,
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

it('reads the browser switch and rejects unknown values', () => {
  expect(requestedEngineBrowser({})).toBe('chromium')
  expect(requestedEngineBrowser({ FORGE_WEB_ENGINE_BROWSER: 'webkit' })).toBe('webkit')
  expect(() => requestedEngineBrowser({ FORGE_WEB_ENGINE_BROWSER: 'safari' })).toThrow()
})

it('refuses a run unless the release ships a Wasm entry', () => {
  const withoutWasm = release({ runtimes: {} })
  const withWasm = release({ runtimes: { wasm: { worker: 'web/engine-wasm-worker.js' } } })

  expect(() => assertReleaseShipsWasm('/missing/release.json')).toThrow(/built release/)
  expect(() => assertReleaseShipsWasm(withoutWasm)).toThrow(/no Wasm runtime entry/)
  expect(() => assertReleaseShipsWasm(withWasm)).not.toThrow()
})

it('counts only a run that reached a result as complete', () => {
  expect(['win', 'loss', 'draw'].every((outcome) => completedRun({ outcome } as never))).toBe(true)
  expect(completedRun({ outcome: 'failure' })).toBe(false)
  expect(completedRun({ outcome: 'budget' })).toBe(false)
})
