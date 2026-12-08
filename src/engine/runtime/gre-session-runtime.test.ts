import { afterEach, beforeEach, expect, it, mock, spyOn } from 'bun:test'
import { GreSessionStore } from './gre-session'
import type { GreStore } from './gre-store'
import { offlineGreStore } from '../testing/offline-match'
import { BrowserEngine } from '../worker/browser-engine'
import { FakeRuntimeWorker, runtimeRelease, WASM_URL } from '../testing/runtime-worker'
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

/** A session whose engines run fake workers; the first worker fails before the catalog. */
function session(failFirstWasm: boolean) {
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
      ),
    { store: greStore, reportFailure },
  )
  store.startBrowser({ gameType: 'constructed', seat1Deck: '60 Forest', seat2Deck: '60 Mountain' })
  return { store, workers }
}

it('ends a failed start in the failed event with its stage, and the retry plays on a fresh worker', async () => {
  const selected = track(
    spyOn(analytics, 'trackEngineRuntimeSelected').mockImplementation(() => {}),
  )
  const lifecycle = track(spyOn(analytics, 'trackBrowserLifecycle').mockImplementation(() => {}))
  const { store, workers } = session(true)
  try {
    expect(store.connectBrowser(store.config!)).rejects.toThrow('start failed')

    expect(store.snapshot().browserPhase).toBe('failed')
    expect(workers[0]!.terminated).toBe(true)
    const failed = lifecycle.mock.calls.find(([stage]) => stage === 'failed')
    expect(failed?.[2]).toMatchObject({ operation: 'initialize', failedStage: 'module-compile' })
    expect(reportFailure).toHaveBeenCalledTimes(1)

    expect(await store.playAgain()).toBe(true)
    await store.connectBrowser(store.config!)

    expect(store.snapshot().browserPhase).toBe('active')
    expect(workers.map((worker) => worker.url)).toEqual([WASM_URL, WASM_URL])
    expect(store.config?.engineRuntime).toBe('wasm')
    // Each worker start reports its runtime and device, with its attempt's context.
    expect(selected.mock.calls.map(([data]) => data)).toEqual([
      { runtime: 'wasm', device: 'desktop' },
      { runtime: 'wasm', device: 'desktop' },
    ])
    expect(selected.mock.calls[1]![1]).toMatchObject({ attemptId: store.config!.attemptId })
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
