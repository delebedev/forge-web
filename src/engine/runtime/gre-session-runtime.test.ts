import { afterEach, beforeEach, expect, it, mock, spyOn } from 'bun:test'
import { GreSessionStore } from './gre-session'
import type { GreStore } from './gre-store'
import { offlineGreStore } from '../testing/offline-match'
import { BrowserEngine } from '../worker/browser-engine'
import { EngineRuntimePolicy } from '../worker/browser-runtime'
import { CHEERPJ_URL, FakeRuntimeWorker, runtimeRelease, WASM_URL } from '../testing/runtime-worker'
import * as router from '@shared/router'
import * as analytics from '@shared/observability/analytics'
import type * as reporting from '@shared/observability/reporting'

let greStore: GreStore
let reportFailure: ReturnType<typeof mock<typeof reporting.reportBrowserFailure>>
let restore: (() => void)[] = []

beforeEach(() => {
  greStore = offlineGreStore()
  reportFailure = mock<typeof reporting.reportBrowserFailure>(() => {})
  const navigate = spyOn(router, 'reactNavigate').mockImplementation(() => {})
  restore = [() => navigate.mockRestore()]
})

afterEach(() => {
  greStore.clearSession()
  restore.forEach((undo) => undo())
})

function track<T>(tracked: T & { mockRestore(): void }): T {
  restore.push(() => tracked.mockRestore())
  return tracked
}

/** A session whose engines run fake workers; the first Wasm worker fails before the catalog. */
function session(failFirstWasm: boolean) {
  const runtimes = new EngineRuntimePolicy({
    wasmShare: 100,
    desktop: () => true,
    override: () => null,
    wasmSupported: () => true,
  })
  const workers: FakeRuntimeWorker[] = []
  const store = new GreSessionStore(
    null,
    (onEvent) =>
      new BrowserEngine(
        onEvent,
        (url) => {
          const worker = new FakeRuntimeWorker(url)
          if (failFirstWasm && workers.length === 0) {
            worker.initializeFailure = { stages: [] }
          }
          workers.push(worker)
          return worker as unknown as Worker
        },
        { heartbeatIntervalMs: 60_000 },
        () => Promise.resolve(runtimeRelease()),
        () => null,
        runtimes,
      ),
    { store: greStore, reportFailure },
  )
  store.startBrowser({ gameType: 'constructed', seat1Deck: '60 Forest', seat2Deck: '60 Mountain' })
  return { store, workers }
}

it('starts the match on CheerpJ after a Wasm start failure and reports only the fallback', async () => {
  const fallback = track(
    spyOn(analytics, 'trackEngineRuntimeFallback').mockImplementation(() => {}),
  )
  const selected = track(
    spyOn(analytics, 'trackEngineRuntimeSelected').mockImplementation(() => {}),
  )
  const lifecycle = track(spyOn(analytics, 'trackBrowserLifecycle').mockImplementation(() => {}))
  const gameStart = track(spyOn(analytics, 'trackGameStart').mockImplementation(() => {}))
  const { store, workers } = session(true)
  try {
    await store.connectBrowser(store.config!)

    expect(workers.map((worker) => worker.url)).toEqual([WASM_URL, CHEERPJ_URL])
    expect(store.snapshot().browserPhase).toBe('active')
    expect(store.config?.engineRuntime).toBe('cheerpj')
    expect(reportFailure).not.toHaveBeenCalled()
    expect(fallback).toHaveBeenCalledTimes(1)
    expect(fallback.mock.calls[0]![0]).toMatchObject({
      from: 'wasm',
      to: 'cheerpj',
      stage: 'module-compile',
    })
    expect(fallback.mock.calls[0]![1]).toMatchObject({
      attemptId: store.config!.attemptId,
      engineRuntime: 'wasm',
    })
    // Each worker start reports its runtime and why, with the attempt's context.
    expect(selected.mock.calls.map(([data]) => data)).toEqual([
      { runtime: 'wasm', reason: 'rollout', wasmShare: 100, device: 'desktop' },
      { runtime: 'cheerpj', reason: 'fallback', wasmShare: 100, device: 'desktop' },
    ])
    expect(selected.mock.calls[0]![1]).toMatchObject({ attemptId: store.config!.attemptId })
    expect(lifecycle.mock.calls.map(([stage]) => stage)).not.toContain('failed')
    expect(lifecycle).toHaveBeenCalledWith(
      'match-started',
      expect.objectContaining({ engineRuntime: 'cheerpj' }),
      expect.anything(),
    )
    expect(gameStart).toHaveBeenCalledWith(expect.objectContaining({ engineRuntime: 'cheerpj' }))
  } finally {
    store.clear()
  }
})

it('names the runtime on the match start, failure event and failure report', async () => {
  const lifecycle = track(spyOn(analytics, 'trackBrowserLifecycle').mockImplementation(() => {}))
  const gameStart = track(spyOn(analytics, 'trackGameStart').mockImplementation(() => {}))
  const { store, workers } = session(false)
  try {
    const matchId = await store.connectBrowser(store.config!)
    expect(gameStart).toHaveBeenCalledWith(expect.objectContaining({ engineRuntime: 'wasm' }))
    expect(greStore.reportingContext()).toMatchObject({ engine_runtime: 'wasm' })

    workers[0]!.emit('match-error', JSON.stringify([matchId, 'engine fault']))
    await new Promise((resolve) => setTimeout(resolve, 5))

    expect(store.snapshot().browserPhase).toBe('failed')
    expect(lifecycle).toHaveBeenCalledWith(
      'failed',
      expect.objectContaining({ engineRuntime: 'wasm' }),
      expect.anything(),
    )
    expect(reportFailure.mock.calls[0]?.[2]).toMatchObject({ engineRuntime: 'wasm' })
  } finally {
    store.clear()
  }
})

it('starts a new attempt without the previous attempt runtime', async () => {
  const { store } = session(false)
  try {
    await store.connectBrowser(store.config!)
    expect(store.config?.engineRuntime).toBe('wasm')
    // The next attempt names its runtime once its engine connects it.
    expect(await store.playAgain()).toBe(true)
    expect(store.config?.engineRuntime).toBeUndefined()
  } finally {
    store.clear()
  }
})
