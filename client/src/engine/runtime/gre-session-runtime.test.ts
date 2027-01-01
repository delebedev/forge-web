import { afterEach, beforeEach, expect, it, mock, spyOn } from 'bun:test'
import { GreSessionStore } from './gre-session'
import { startAutoRetryable } from '../worker/browser-runtime'
import type { BrowserFailureDiagnostic } from '@shared/observability/analytics'
import type { GreStore } from './gre-store'
import { offlineGreStore } from '../testing/offline-match'
import { BrowserEngine } from '../worker/browser-engine'
import { FakeRuntimeWorker, runtimeRelease, WASM_URL } from '../testing/runtime-worker'
import { LiveMatchMarkers } from './browser-match-marker'
import { fakeOrigin } from '../testing/live-match-origin'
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

/** A session whose engines run fake workers; the first `failures` workers fail before the catalog. */
function session(
  failures: number | boolean,
  markers = new LiveMatchMarkers(fakeOrigin().page().marker),
  holdInitialization = false,
) {
  const failing = Number(failures)
  const workers: FakeRuntimeWorker[] = []
  const store = new GreSessionStore(
    null,
    (onEvent) =>
      new BrowserEngine(
        onEvent,
        (url) => {
          const worker = new FakeRuntimeWorker(url)
          if (holdInitialization) {
            worker.initializeFailure = 'hang'
          } else if (workers.length < failing) {
            worker.initializeFailure = { stages: [] }
          }
          workers.push(worker)
          return worker as unknown as Worker
        },
        { heartbeatIntervalMs: 60_000 },
        () => Promise.resolve(runtimeRelease()),
      ),
    { store: greStore, reportFailure, markers },
  )
  store.startBrowser({ gameType: 'constructed', seat1Deck: '60 Forest', seat2Deck: '60 Mountain' })
  return { store, workers }
}

it('starting during a deck check keeps the same download wait visible', async () => {
  const { store, workers } = session(0, undefined, true)
  const deck = store.checkDecklist('60 Forest', 'constructed', false).catch(() => {})
  try {
    await new Promise((resolve) => setTimeout(resolve, 0))
    const worker = workers[0]!
    worker.emit('asset-wait', { state: 'waiting' })
    expect(store.snapshot().browserStatus).toBe('')
    const playing = store.connectBrowser(store.config!).catch((error: unknown) => error)
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(store.snapshot().browserStatus).toBe('Still downloading game files…')
    worker.emit('asset-wait', { state: 'resumed' })
    expect(store.snapshot().browserStatus).toBe('')
    const initialize = worker.commands.find(({ type }) => type === 'initialize')!
    worker.emit('reply', { id: initialize.id, result: 'catalog-1' })
    expect(await playing).toBe(store.config!.matchId!)
  } finally {
    store.clear()
    await deck
  }
})

it('restarts a failed start once on a fresh worker before the player sees it', async () => {
  const lifecycle = track(spyOn(analytics, 'trackBrowserLifecycle').mockImplementation(() => {}))
  const { store, workers } = session(1)
  try {
    const first = store.config!
    expect(store.connectBrowser(first)).rejects.toMatchObject({ name: 'AbortError' })
    await new Promise((resolve) => setTimeout(resolve, 0))

    // The player still sees a start in progress, saying it starts again.
    expect(store.snapshot().browserPhase).toBe('preparing')
    expect(store.snapshot().browserStatus).toBe('Starting again with a fresh engine…')
    expect(workers[0]!.terminated).toBe(true)
    expect(store.config).toMatchObject({
      attemptId: first.attemptId,
      matchId: first.matchId,
      autoRetry: true,
    })
    const stages = () => lifecycle.mock.calls.map(([stage]) => stage)
    expect(stages()).toContain('auto-retry')
    expect(stages()).not.toContain('failed')
    const retried = lifecycle.mock.calls.find(([stage]) => stage === 'auto-retry')
    expect(retried?.[1]).not.toHaveProperty('autoRetry')
    expect(retried?.[2]).toMatchObject({ operation: 'initialize', failedStage: 'module-compile' })
    expect(reportFailure).toHaveBeenCalledTimes(1)

    await store.connectBrowser(store.config!)

    expect(store.snapshot().browserPhase).toBe('active')
    expect(workers.map((worker) => worker.url)).toEqual([WASM_URL, WASM_URL])
    const started = lifecycle.mock.calls.find(([stage]) => stage === 'match-started')
    expect(started?.[1]).toMatchObject({ attemptId: first.attemptId, autoRetry: true })
    expect(stages()).not.toContain('failed')
  } finally {
    store.clear()
  }
})

it('records a page exit during the restart as cancelling the restart', async () => {
  const lifecycle = track(spyOn(analytics, 'trackBrowserLifecycle').mockImplementation(() => {}))
  const { store } = session(1)
  try {
    const first = store.config!
    expect(store.connectBrowser(first)).rejects.toMatchObject({ name: 'AbortError' })
    await new Promise((resolve) => setTimeout(resolve, 0))

    globalThis.dispatchEvent(new Event('pagehide'))

    const cancelled = lifecycle.mock.calls.filter(([stage]) => stage === 'cancelled')
    expect(cancelled).toHaveLength(1)
    expect(cancelled[0]?.[1]).toMatchObject({ attemptId: first.attemptId, autoRetry: true })
  } finally {
    store.clear()
  }
})

it('ends a start whose restart also fails in the failed event, and Retry plays on a fresh worker', async () => {
  const lifecycle = track(spyOn(analytics, 'trackBrowserLifecycle').mockImplementation(() => {}))
  const { store, workers } = session(2)
  try {
    expect(store.connectBrowser(store.config!)).rejects.toMatchObject({ name: 'AbortError' })
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(store.connectBrowser(store.config!)).rejects.toThrow('start failed')
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(store.snapshot().browserPhase).toBe('failed')
    expect(workers.map((worker) => worker.terminated)).toEqual([true, true])
    const failed = lifecycle.mock.calls.filter(([stage]) => stage === 'failed')
    expect(failed).toHaveLength(1)
    expect(failed[0]?.[1]).toMatchObject({ autoRetry: true })
    expect(failed[0]?.[2]).toMatchObject({ operation: 'initialize', failedStage: 'module-compile' })
    expect(reportFailure).toHaveBeenCalledTimes(2)

    expect(await store.playAgain()).toBe(true)
    expect(store.config?.autoRetry).toBeUndefined()
    await store.connectBrowser(store.config!)

    expect(store.snapshot().browserPhase).toBe('active')
    expect(workers.map((worker) => worker.url)).toEqual([WASM_URL, WASM_URL, WASM_URL])
  } finally {
    store.clear()
  }
})

it('restarts any failed start except a slow download', () => {
  const failure = (detail: Partial<BrowserFailureDiagnostic>): BrowserFailureDiagnostic => ({
    category: 'runtime',
    operation: 'initialize',
    kind: 'timeout',
    lastStage: 'runtime-ready',
    ...detail,
  })
  expect(startAutoRetryable(failure({ kind: 'engine-error' }))).toBe(true)
  // A stall after the runtime loaded is the engine's, and a fresh module can clear it.
  expect(startAutoRetryable(failure({ commandDeadline: 'idle' }))).toBe(true)
  expect(startAutoRetryable(failure({ commandDeadline: 'idle', lastStage: 'initializing' }))).toBe(
    false,
  )
  expect(startAutoRetryable(failure({ commandDeadline: 'ceiling' }))).toBe(false)
  expect(startAutoRetryable(failure({ downloadFailed: true }))).toBe(false)
  // The worker already fetched a stalled download three times, in any stage.
  expect(
    startAutoRetryable(
      failure({
        kind: 'command-error',
        downloadStalled: true,
        lastStage: 'catalog-download',
      }),
    ),
  ).toBe(false)
  // The same browser compiles the same module just as slowly on a fresh worker.
  expect(
    startAutoRetryable(failure({ kind: 'compile-timeout', lastStage: 'module-verified' })),
  ).toBe(false)
})

it('marks a started match live until it fails, is left, or the next game replaces it', async () => {
  const lifecycle = track(spyOn(analytics, 'trackBrowserLifecycle').mockImplementation(() => {}))
  const markers = new LiveMatchMarkers(fakeOrigin().page().marker)
  const { store, workers } = session(false, markers)
  try {
    expect(markers.read()).toEqual([])
    const matchId = await store.connectBrowser(store.config!)
    expect(markers.read()).toEqual([
      expect.objectContaining({
        attemptId: store.config!.attemptId,
        matchId,
        gameType: 'constructed',
        engineBuild: store.config!.engineBuild,
      }),
    ])

    workers[0]!.emit('match-error', JSON.stringify([matchId, 'engine fault']))
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(store.snapshot().browserPhase).toBe('failed')
    expect(markers.read()).toEqual([])
    // A failure says whether the page was hidden, and for how long during the attempt.
    const failed = lifecycle.mock.calls.find(([stage]) => stage === 'failed')
    expect(failed?.[2]).toMatchObject({ hidden: false, hiddenMs: 0 })

    expect(await store.playAgain()).toBe(true)
    await store.connectBrowser(store.config!)
    expect(markers.read().map((entry) => entry.attemptId)).toEqual([store.config!.attemptId!])
    // Starting another game replaces the match: it is not lost, even if the new start never runs.
    store.startBrowser(
      { gameType: 'constructed', seat1Deck: '60 Forest', seat2Deck: '60 Mountain', seed: 7 },
      false,
    )
    expect(markers.read()).toEqual([])

    await store.connectBrowser(store.config!)
    expect(markers.read()).toHaveLength(1)
    expect(await store.leave()).toBe(true)
    expect(markers.read()).toEqual([])
  } finally {
    store.clear()
  }
})
