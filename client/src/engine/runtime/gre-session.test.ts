import { browserContext } from './browser-context'
import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test'
import { GreSessionStore, playerFailureText } from './gre-session'
import { parseGreMatchConfig } from './gre-match'
import { BrowserDeckRejected, BrowserEngine, BrowserEngineFailure } from '../worker/browser-engine'
import { BrowserMatchSource, type BrowserEngineEvent } from '../worker/browser-match-source'
import { STALE_PAGE_REFUSAL } from '../worker/engine-commands'
import type { BrowserFailureDiagnostic } from '@shared/observability/analytics'
import type { GreStore } from './gre-store'
import { offlineGreStore } from '../testing/offline-match'
import { LiveMatchMarkers } from './browser-match-marker'
import { attemptVisibility } from './page-visibility'
import { fakeOrigin } from '../testing/live-match-origin'
import type { GreFrameBatch, GreFrameSink, GreFrameSource } from './gre-frame-source'
import { availableActions, fullGameState } from '../testing/gre-test-frames'
import { ActionType, GameObjectType, GREMessageType, ZoneType } from '@engine/generated/gre'
import { applyGsmToTables, type GreTables } from '@engine/state/gre-tables'
import { parseGreCardMeta } from './gre-card-meta'
import * as router from '@shared/router'
import * as analytics from '@shared/observability/analytics'
import type * as reporting from '@shared/observability/reporting'
import { BrowserReplayCollector } from '@engine/replay/browser-replay-collector'
import * as recovery from '../worker/browser-match-recovery'
import { FrameChain } from '../worker/frame-chain'
import * as browserRelease from '../worker/browser-release'
import type { BrowserRelease } from '../worker/browser-release'
import { GameReleases } from './game-releases'
import { buildBootstrapMessages } from '@engine/wire/gre-bootstrap'
import { buildGreWrapper } from '@engine/wire/gre-proto'
import { LiveRelease, liveRelease } from '@shared/release/live-release'
import { localStore } from '@shared/browser-storage'
import type { GateAnswer, GateName } from '@contract/feature-gates'
import { featureGates, GateAnswers } from '@shared/release/feature-gates'
import * as copyCheck from '@shared/observability/copy-check-analytics'
import { copiesOver, endCopies, packCopy } from './match-copies'
import { MatchReopenings } from './match-reopenings'
import { MemorySavedMatches, SAVED_MATCH_TTL_MS, type SavedMatch } from './saved-match'

let greStore: GreStore
let reportFailure: ReturnType<typeof mock<typeof reporting.reportBrowserFailure>>

let todaysRelease: ReturnType<typeof spyOn>
beforeEach(() => {
  greStore = offlineGreStore()
  reportFailure = mock<typeof reporting.reportBrowserFailure>(() => {})
  todaysRelease = spyOn(browserRelease, 'getBrowserRelease').mockResolvedValue({
    releaseId: 'engine-a',
  } as BrowserRelease)
})

afterEach(() => {
  todaysRelease.mockRestore()
  greStore.clearSession()
})

function sessionStore(
  config?: ConstructorParameters<typeof GreSessionStore>[0],
  factory?: ConstructorParameters<typeof GreSessionStore>[1],
): GreSessionStore {
  return new GreSessionStore(config, factory, {
    store: greStore,
    reportFailure,
    release: { reloadBeforeStart: () => false, reload: () => true },
  })
}

/** Today's engine is `live`; the site still has the files of `earlier`. */
function releasesWith(live: () => Promise<string>, earlier: string[] = []): GameReleases {
  return new GameReleases(
    async () => ({ releaseId: await live() }),
    async (releaseId) =>
      earlier.includes(releaseId) ? ({ releaseId } as unknown as BrowserRelease) : null,
  )
}

/** Puts the attempt on its automatic restart, so a start failure ends it in the failed panel. */
function onRestart(session: GreSessionStore): void {
  session.config = { ...session.config!, autoRetry: true }
}

it('keeps public browser challenges off the replay upload path', async () => {
  const upload = spyOn(greStore, 'uploadBrowserReplay')
  const session = sessionStore({
    execution: 'browser',
    gameType: 'puzzle',
    challengeId: 'bolt-at-three-v1',
  })
  try {
    expect(await session.uploadBrowserReplay('feedback')).toBe(false)
    expect(upload).not.toHaveBeenCalled()
  } finally {
    upload.mockRestore()
  }
})

it('replaces browser metadata and state when starting another browser game', async () => {
  let sink: GreFrameSink | null = null
  const source: GreFrameSource = {
    isOpen: true,
    canSend: false,
    start: (next) => {
      sink = next
    },
    stop: () => {},
    send: () => {},
  }
  const frame = fullGameState(1, {
    zones: [{ zoneId: 31, type: ZoneType.Hand, ownerSeatId: 1, objectInstanceIds: [100] }],
    gameObjects: [{ instanceId: 100, grpId: 42, ownerSeatId: 1, controllerSeatId: 1 }],
  })
  const session = sessionStore({ execution: 'browser', gameType: 'constructed' })
  try {
    greStore.connectSource(source, {
      execution: 'browser',
      matchId: 'browser-old',
      fetchCardMeta: async () => parseGreCardMeta({ 42: { name: 'Browser card' } }),
    })
    sink!.onBatch({ byteLength: 0, messages: [frame] })
    await Bun.sleep(70)
    expect(greStore.hand[0]?.name).toBe('Browser card')
    session.start({ execution: 'browser', gameType: 'constructed' }, false)
    expect(greStore.hand).toHaveLength(0)
    greStore.attachSource(source)
    sink!.onBatch({ byteLength: 0, messages: [frame] })
    await Bun.sleep(70)
    expect(greStore.hand).toHaveLength(1)
    expect(greStore.hand[0]?.name).not.toBe('Browser card')
  } finally {
    session.clear()
  }
})

it('asks once per match whether to copy its engine, and replaces one of the other kind', async () => {
  const navigate = spyOn(router, 'reactNavigate').mockImplementation(() => {})
  const connect = spyOn(greStore, 'connectSource').mockImplementation(() => {})
  let copies = true
  let asked = 0
  const engines: { images: boolean; dispose: ReturnType<typeof mock<() => void>> }[] = []
  const session = new GreSessionStore(
    null,
    (_events, _release, plain = false) => {
      const engine = {
        images: !plain,
        releaseId: 'engine-a',
        checkDecklist: async () => ({}),
        createMatch: async () => ({
          matchId: 'match-1',
          source: { isOpen: true, interrupted: new AbortController().signal },
        }),
        copyMatch: async () => ({ refused: 'busy' }),
        dispose: mock(() => {}),
      }
      engines.push(engine)
      return engine as unknown as BrowserEngine
    },
    {
      store: greStore,
      reportFailure,
      release: { reloadBeforeStart: () => false, reload: () => true },
      copies: (config) => {
        asked++
        return copies && !config?.privateMatch
      },
    },
  )
  const play = async (extra: object) => {
    session.startBrowser({
      gameType: 'constructed',
      seat1Deck: '60 Forest',
      seat2Deck: '60 Forest',
    })
    Object.assign(session.config!, extra)
    asked = 0
    await session.connectBrowser(session.config!)
    expect(asked).toBe(1)
    return engines.at(-1)!.images
  }
  try {
    // The deck check left an engine that can.
    await session.checkDecklist('60 Forest', 'constructed', false)
    expect(await play({})).toBe(true)
    expect(engines).toHaveLength(1)
    endCopies('stats-broken', 'not-kept')
    expect(await play({ attemptId: 'broken' })).toBe(false)
    expect(engines[0]!.dispose).toHaveBeenCalled()
    expect(await play({})).toBe(true)
    expect(await play({ privateMatch: true })).toBe(false)
    // Turned off between a deck check, which starts the engine, and the game.
    session.clear()
    await session.checkDecklist('60 Forest', 'constructed', false)
    expect(engines.at(-1)!.images).toBe(true)
    copies = false
    const checked = engines.at(-1)!
    expect(await play({})).toBe(false)
    expect(checked.dispose).toHaveBeenCalled()
    // While they are off, a deck check starts the engine the game then keeps.
    session.clear()
    await session.checkDecklist('60 Forest', 'constructed', false)
    const started = engines.length
    expect(await play({})).toBe(false)
    expect(engines).toHaveLength(started)
    // And on again.
    copies = true
    expect(await play({})).toBe(true)
  } finally {
    localStore.removeItem('forge:gre:copying')
    session.clear()
    navigate.mockRestore()
    connect.mockRestore()
  }
})

it('tries the last copy once the game is over, until the next game starts', async () => {
  const navigate = spyOn(router, 'reactNavigate').mockImplementation(() => {})
  const connect = spyOn(greStore, 'connectSource').mockImplementation(() => {})
  const copyWith = spyOn(greStore.saver, 'copyWith').mockImplementation(() => {})
  const told = spyOn(copyCheck, 'trackCopyCheck').mockImplementation(() => {})
  const session = new GreSessionStore(
    null,
    () =>
      ({
        images: true,
        releaseId: 'engine-a',
        createMatch: async () => ({
          matchId: 'match-1',
          source: { isOpen: true, interrupted: new AbortController().signal },
        }),
        stand: async () => ({ tape: [], random: 0 }),
        dispose: () => {},
      }) as unknown as BrowserEngine,
    {
      store: greStore,
      reportFailure,
      release: { reloadBeforeStart: () => false, reload: () => true },
      copies: () => true,
    },
  )
  const play = async () => {
    session.startBrowser({
      gameType: 'constructed',
      seat1Deck: '60 Forest',
      seat2Deck: '60 Forest',
    })
    await session.connectBrowser(session.config!)
  }
  try {
    await play()
    const over = copyWith.mock.lastCall![2]!
    over(packCopy({ engineBuild: 'engine-a', image: new Uint8Array([1]), tape: [], random: 0 }), [])
    await Bun.sleep(20)
    expect(told).not.toHaveBeenCalled()
    await play()
    expect(told.mock.calls.map(([, { reason }]) => reason)).toEqual(['next-game'])
  } finally {
    session.clear()
    for (const spy of [navigate, connect, copyWith, told]) {
      spy.mockRestore()
    }
  }
})

it('owns browser launches, retries, and disposal without server match requests', async () => {
  class SessionWorker {
    onmessage: ((event: MessageEvent<BrowserEngineEvent>) => void) | null = null
    onerror: ((event: ErrorEvent) => void) | null = null
    onmessageerror: (() => void) | null = null
    commands: Array<{ type: string; id?: number; [key: string]: unknown }> = []
    terminated = false

    postMessage(command: { type: string; id?: number; [key: string]: unknown }): void {
      if (command.type === 'heartbeat') {
        queueMicrotask(() =>
          this.onmessage?.({
            data: { event: 'heartbeat', data: { nonce: command['nonce'] }, at: 0 },
          } as MessageEvent<BrowserEngineEvent>),
        )
        return
      }
      this.commands.push(command)
      if (command.id == null) {
        return
      }
      if (command.type === 'initialize') {
        queueMicrotask(() =>
          this.onmessage?.({
            data: { event: 'initializing', data: {}, at: 0 },
          } as MessageEvent<BrowserEngineEvent>),
        )
        queueMicrotask(() =>
          this.onmessage?.({
            data: {
              event: 'module-progress',
              data: { loadedBytes: 2_097_152, totalBytes: 31_457_280 },
              at: 0,
            },
          } as MessageEvent<BrowserEngineEvent>),
        )
      }
      const result = command.type === 'start' ? { matchId: command['matchId'] } : undefined
      queueMicrotask(() =>
        this.onmessage?.({
          data: { event: 'reply', data: { id: command.id, result }, at: 0 },
        } as MessageEvent<BrowserEngineEvent>),
      )
    }

    terminate(): void {
      this.terminated = true
    }
  }

  const previousFetch = globalThis.fetch
  const requests: string[] = []
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    requests.push(String(input))
    throw new Error('Unexpected server request')
  }) as unknown as typeof fetch
  const navigate = spyOn(router, 'reactNavigate').mockImplementation(() => {})
  const worker = new SessionWorker()
  const session = sessionStore(
    null,
    (onEvent) =>
      new BrowserEngine(onEvent, () => worker as unknown as Worker, {
        heartbeatIntervalMs: 60_000,
      }),
  )
  const progress: unknown[] = []
  const unsubscribe = session.subscribe(() => progress.push(session.snapshot().browserProgress))

  try {
    session.startBrowser({
      gameType: 'commander',
      seat1Deck: '99 Island\nCommander\n1 Empress Galina',
      seat2Deck: '99 Mountain\nCommander\n1 Zo-Zu the Punisher',
      seed: 42,
    })
    const first = session.config!
    await session.connectBrowser(first)
    expect(progress).toContainEqual({ kind: 'rules', done: 2_097_152, total: 31_457_280 })

    expect(greStore.currentMatchId).toBe(first.matchId!)
    expect(greStore.currentGameType).toBe('commander')
    expect(worker.commands.find((command) => command.type === 'start')).toMatchObject({
      matchId: first.matchId,
      gameType: 'commander',
      seed: 42,
    })

    expect(await session.playAgain()).toBe(true)
    const second = session.config!
    expect(second.attemptId).not.toBe(first.attemptId)
    expect(second.matchId).not.toBe(first.matchId)
    expect(second.seed).not.toBe(first.seed)
    await session.connectBrowser(second)
    expect(worker.commands.map(({ type }) => type).filter((type) => type !== 'send')).toEqual([
      'initialize',
      'start',
      'close',
      'start',
    ])

    const navigationCount = navigate.mock.calls.length
    session.startBrowser(
      parseGreMatchConfig(
        JSON.stringify({
          execution: 'browser',
          gameType: 'puzzle',
          puzzle: 'bolt-at-three-v1',
          puzzleText: '[metadata]\nGoal:Win',
          seed: 42,
        }),
      )!,
      false,
    )
    await session.connectBrowser(session.config!)
    expect(navigate).toHaveBeenCalledTimes(navigationCount)
    expect(worker.commands.filter((command) => command.type === 'start').at(-1)).toMatchObject({
      type: 'start',
      gameType: 'puzzle',
      puzzleId: 'bolt-at-three-v1',
      puzzleText: '[metadata]\nGoal:Win',
    })
    expect(await session.playAgain()).toBe(true)
    await session.connectBrowser(session.config!)
    expect(worker.commands.filter((command) => command.type === 'initialize')).toHaveLength(1)
    expect(worker.commands.filter((command) => command.type === 'start').at(-1)).toMatchObject({
      type: 'start',
      gameType: 'puzzle',
      puzzleId: 'bolt-at-three-v1',
      puzzleText: '[metadata]\nGoal:Win',
    })

    expect(await session.leave()).toBe(true)
    expect(worker.terminated).toBe(true)
    expect(
      requests.every((url) => url.includes('/browser-replays/') && url.endsWith('/chunks')),
    ).toBe(true)
  } finally {
    unsubscribe()
    session.clear()
    globalThis.fetch = previousFetch
    navigate.mockRestore()
  }
})

it('routes native start rejection through browser failure recovery', async () => {
  class RejectingWorker {
    onmessage: ((event: MessageEvent<BrowserEngineEvent>) => void) | null = null
    onerror: ((event: ErrorEvent) => void) | null = null
    onmessageerror: (() => void) | null = null
    terminated = false

    postMessage(command: { type: string; id?: number; nonce?: number }): void {
      if (command.type === 'failure-diagnostic') {
        queueMicrotask(() =>
          this.onmessage?.({
            data: {
              event: 'failure-diagnostic',
              data: { runtime: 'available', heapUsed: 123 },
              at: 0,
            },
          } as MessageEvent<BrowserEngineEvent>),
        )
      } else if (command.type === 'heartbeat') {
        queueMicrotask(() =>
          this.onmessage?.({
            data: { event: 'heartbeat', data: { nonce: command.nonce }, at: 0 },
          } as MessageEvent<BrowserEngineEvent>),
        )
      } else if (command.id != null) {
        queueMicrotask(() =>
          this.onmessage?.({
            data: {
              event: 'reply',
              data: {
                id: command.id,
                ...(command.type === 'start' ? { error: 'Native start rejected' } : {}),
              },
              at: 0,
            },
          } as MessageEvent<BrowserEngineEvent>),
        )
      }
    }

    terminate(): void {
      this.terminated = true
    }
  }

  const navigate = spyOn(router, 'reactNavigate').mockImplementation(() => {})
  const retained = spyOn(greStore, 'retainBrowserFailure')
  const worker = new RejectingWorker()
  const session = sessionStore(
    null,
    (onEvent) => new BrowserEngine(onEvent, () => worker as unknown as Worker),
  )

  try {
    session.startBrowser({
      gameType: 'constructed',
      seat1Deck: '60 Forest',
      seat2Deck: '60 Mountain',
      seed: 42,
    })
    onRestart(session)
    const failure = await session.connectBrowser(session.config!).catch((error: unknown) => error)
    expect(failure).toBeInstanceOf(Error)
    expect((failure as Error).message).toBe('Native start rejected')
    expect(session.snapshot().browserPhase).toBe('failed')
    expect(session.snapshot().browserError).toBe('Native start rejected')
    expect(worker.terminated).toBe(true)
    expect(retained).toHaveBeenCalledWith(
      expect.objectContaining({ runtime: 'available', heapUsed: 123, failureOperation: 'start' }),
    )
  } finally {
    session.clear()
    retained.mockRestore()
    navigate.mockRestore()
  }
})

it('refuses an unsupported position before Forge can silently skip a card', async () => {
  const engine = new BrowserEngine(() => {})
  const create = spyOn(engine, 'createMatch')
  const check = spyOn(engine, 'validatePuzzle').mockResolvedValue({ status: 'Invalid' })
  const session = sessionStore(null, () => engine)
  try {
    session.startBrowser(
      {
        gameType: 'puzzle',
        privateMatch: true,
        challengeId: 'linked-position',
        puzzleText: 'opening',
      },
      false,
    )
    const failure = await session.connectBrowser(session.config!).catch((error: unknown) => error)
    expect(failure).toMatchObject({
      message: 'This position is unsupported. Ask for a fresh link.',
    })
    expect(check).toHaveBeenCalledWith('opening')
    expect(create).not.toHaveBeenCalled()
  } finally {
    session.clear()
    create.mockRestore()
    check.mockRestore()
  }
})

it('refuses a saved deck whose cards the format does not allow', async () => {
  const engine = new BrowserEngine(() => {})
  const createMatch = spyOn(engine, 'createMatch')
  const check = spyOn(engine, 'checkDecklist').mockImplementation(async (text) => ({
    mainboard: [],
    sideboard: [],
    commandZone: [],
    errors: text.includes('5 Grizzly Bears') ? ['Grizzly Bears allows at most 4 copies.'] : [],
  }))
  const navigate = spyOn(router, 'reactNavigate').mockImplementation(() => {})
  const session = sessionStore(null, () => engine)
  try {
    session.startBrowser({
      gameType: 'constructed',
      seat1Deck: '60 Forest',
      seat2Deck: '55 Forest\n5 Grizzly Bears',
      savedDecks: [1, 2],
      seed: 42,
    })
    const failure = await session.connectBrowser(session.config!).catch((error: unknown) => error)
    expect(failure).toBeInstanceOf(BrowserDeckRejected)
    expect(failure).toMatchObject({ seat: 2 })
    expect(createMatch).not.toHaveBeenCalled()
  } finally {
    session.clear()
    createMatch.mockRestore()
    check.mockRestore()
    navigate.mockRestore()
  }
})

it('ends an unplayable deck launch without a crash report and keeps the engine', async () => {
  const engine = new BrowserEngine(() => {})
  const rejected = new BrowserDeckRejected(1, 'no-commander', 'Commander section is empty')
  const createMatch = spyOn(engine, 'createMatch').mockImplementation(() =>
    Promise.reject(rejected),
  )
  const navigate = spyOn(router, 'reactNavigate').mockImplementation(() => {})
  const reported = reportFailure
  const lifecycle = spyOn(analytics, 'trackBrowserLifecycle').mockImplementation(() => {})
  const session = sessionStore(null, () => engine)

  try {
    session.startBrowser({
      gameType: 'commander',
      seat1Deck: '99 Island',
      seat2Deck: '99 Mountain\nCommander\n1 Zo-Zu the Punisher',
      seed: 42,
    })
    const failure = await session.connectBrowser(session.config!).catch((error: unknown) => error)

    expect(failure).toBe(rejected)
    expect(reported).not.toHaveBeenCalled()
    expect(lifecycle).toHaveBeenCalledWith(
      'failed',
      expect.anything(),
      expect.objectContaining({ reason: 'deck-rejected', operation: 'start' }),
    )
    expect(session.snapshot().browserPhase).toBe('idle')
    expect(session.snapshot().browserError).toBe('')
    expect(engine.diagnostics().disposed).toBe(false)
  } finally {
    session.clear()
    createMatch.mockRestore()
    lifecycle.mockRestore()
    navigate.mockRestore()
    engine.dispose()
  }
})

/** A tab's sessionStorage, which survives its reloads; restores the global afterwards. */
function tabStorage(): { values: Map<string, string>; restore(): void } {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage')
  const values = new Map<string, string>()
  Object.defineProperty(globalThis, 'sessionStorage', {
    configurable: true,
    value: {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
      removeItem: (key: string) => values.delete(key),
    },
  })
  return {
    values,
    restore: () => {
      if (previous) {
        Object.defineProperty(globalThis, 'sessionStorage', previous)
      } else {
        Reflect.deleteProperty(globalThis, 'sessionStorage')
      }
    },
  }
}

it('reloads a start in a tab on an older release, and the reloaded page starts the same game', async () => {
  const storage = tabStorage()
  const navigate = spyOn(router, 'reactNavigate').mockImplementation(() => {})
  const lifecycle = spyOn(analytics, 'trackBrowserLifecycle').mockImplementation(() => {})
  const reload = mock(() => true)
  let created = 0
  const stale = new GreSessionStore(
    null,
    () => {
      created++
      return new BrowserEngine(() => {})
    },
    {
      store: greStore,
      reportFailure,
      release: { reloadBeforeStart: () => Promise.resolve(true), reload },
    },
  )
  const engine = new BrowserEngine(() => {})
  const createMatch = spyOn(engine, 'createMatch').mockImplementation(() =>
    Promise.reject(new BrowserDeckRejected(1, 'invalid', 'stop here')),
  )

  try {
    stale.startBrowser({
      gameType: 'constructed',
      seat1Deck: '60 Forest',
      seat2Deck: '60 Mountain',
      deckId: 'deck-1',
      seed: 42,
    })
    const first = stale.config!
    const failure = await stale.connectBrowser(first).catch((error: unknown) => error)

    // The old page asks for no engine file and offers no retry: it reloads, once.
    expect(failure).toMatchObject({ name: 'AbortError' })
    expect(created).toBe(0)
    expect(reload).toHaveBeenCalledTimes(1)
    expect(reportFailure).not.toHaveBeenCalled()
    expect(lifecycle).toHaveBeenCalledWith(
      'failed',
      expect.objectContaining({ attemptId: first.attemptId }),
      expect.objectContaining({ reason: 'stale-release', operation: 'start' }),
    )
    expect(stale.snapshot()).toMatchObject({
      browserPhase: 'preparing',
      browserStatus: 'Forge Web was updated. Reloading to start your game…',
      browserError: '',
    })

    // The reloaded page restores the setup as a new attempt that starts, not as a lost game.
    const reloaded = new GreSessionStore(undefined, () => engine, {
      store: greStore,
      reportFailure,
      release: { reloadBeforeStart: () => false, reload },
    })
    expect(reloaded.snapshot().browserPhase).toBe('idle')
    expect(reloaded.config).toMatchObject({
      gameType: 'constructed',
      seat1Deck: '60 Forest',
      seat2Deck: '60 Mountain',
      deckId: 'deck-1',
    })
    expect(reloaded.config!.attemptId).not.toBe(first.attemptId)
    expect(reloaded.config!.matchId).not.toBe(first.matchId)
    await reloaded.connectBrowser(reloaded.config!).catch(() => {})
    expect(createMatch).toHaveBeenCalledWith(
      '60 Forest',
      '60 Mountain',
      42,
      'constructed',
      reloaded.config!.matchId,
      undefined,
      undefined,
      undefined,
    )
    expect(lifecycle).toHaveBeenCalledWith(
      'retry',
      expect.objectContaining({ attemptId: reloaded.config!.attemptId }),
      expect.objectContaining({ reason: 'release-reload' }),
    )
    expect(reload).toHaveBeenCalledTimes(1)

    // The release reload happens once; without the match page's path, a later one is a lost game.
    expect(
      new GreSessionStore(undefined, () => engine, { store: greStore }).snapshot(),
    ).toMatchObject({ browserPhase: 'lost' })
  } finally {
    stale.clear()
    createMatch.mockRestore()
    lifecycle.mockRestore()
    navigate.mockRestore()
    engine.dispose()
    storage.restore()
  }
})

it('a route that builds its setup again after the release reload continues the reloaded attempt', async () => {
  const storage = tabStorage()
  const navigate = spyOn(router, 'reactNavigate').mockImplementation(() => {})
  const lifecycle = spyOn(analytics, 'trackBrowserLifecycle').mockImplementation(() => {})
  const setup = {
    gameType: 'constructed',
    seat1Deck: '60 Forest',
    seat2Deck: '60 Mountain',
  } as const
  const stale = new GreSessionStore(null, () => new BrowserEngine(() => {}), {
    store: greStore,
    reportFailure,
    release: { reloadBeforeStart: () => true, reload: () => true },
  })
  try {
    stale.startBrowser(setup, false)
    await stale.connectBrowser(stale.config!).catch(() => {})
    const reloaded = new GreSessionStore(undefined, () => new BrowserEngine(() => {}), {
      store: greStore,
      reportFailure,
    })
    lifecycle.mockClear()
    reloaded.startBrowser(setup, false)
    expect(lifecycle).toHaveBeenCalledWith(
      'retry',
      expect.objectContaining({ attemptId: reloaded.config!.attemptId }),
      expect.objectContaining({ reason: 'release-reload' }),
    )
    expect(lifecycle).not.toHaveBeenCalledWith('attempt', expect.anything(), expect.anything())
    // The next start in that page is a new game.
    reloaded.startBrowser(setup, false)
    expect(lifecycle).toHaveBeenCalledWith('attempt', expect.anything(), expect.anything())
    reloaded.clear()
  } finally {
    stale.clear()
    lifecycle.mockRestore()
    navigate.mockRestore()
    storage.restore()
  }
})

it('a launch superseded during its release check does not reload', async () => {
  const storage = tabStorage()
  const navigate = spyOn(router, 'reactNavigate').mockImplementation(() => {})
  const lifecycle = spyOn(analytics, 'trackBrowserLifecycle').mockImplementation(() => {})
  let checked: () => void = () => {}
  const check = new Promise<boolean>((resolve) => (checked = () => resolve(true)))
  const reload = mock(() => true)
  const session = new GreSessionStore(null, () => new BrowserEngine(() => {}), {
    store: greStore,
    reportFailure,
    release: { reloadBeforeStart: () => check, reload },
  })
  try {
    session.startBrowser({
      gameType: 'constructed',
      seat1Deck: '60 Forest',
      seat2Deck: '60 Mountain',
    })
    const first = session.connectBrowser(session.config!).catch((error: unknown) => error)
    const second = session.connectBrowser(session.config!).catch((error: unknown) => error)
    checked()
    expect(await first).toMatchObject({
      name: 'AbortError',
      message: 'Browser match start was superseded',
    })
    expect(await second).toMatchObject({ name: 'AbortError' })
    expect(reload).toHaveBeenCalledTimes(1)
  } finally {
    session.clear()
    lifecycle.mockRestore()
    navigate.mockRestore()
    storage.restore()
  }
})

it('a stale tab that cannot remember the start across a reload starts in place', async () => {
  const storage = tabStorage()
  const navigate = spyOn(router, 'reactNavigate').mockImplementation(() => {})
  const lifecycle = spyOn(analytics, 'trackBrowserLifecycle').mockImplementation(() => {})
  const engine = new BrowserEngine(() => {})
  const createMatch = spyOn(engine, 'createMatch').mockImplementation(() =>
    Promise.reject(new BrowserDeckRejected(1, 'invalid', 'stop here')),
  )
  const session = new GreSessionStore(null, () => engine, {
    store: greStore,
    reportFailure,
    release: { reloadBeforeStart: () => true, reload: () => false },
  })
  try {
    session.startBrowser({
      gameType: 'constructed',
      seat1Deck: '60 Forest',
      seat2Deck: '60 Mountain',
    })
    await session.connectBrowser(session.config!).catch(() => {})
    expect(createMatch).toHaveBeenCalledTimes(1)
    expect(storage.values.has('forge:gre:resumeAfterReload')).toBe(false)
    expect(lifecycle).not.toHaveBeenCalledWith(
      'failed',
      expect.anything(),
      expect.objectContaining({ reason: 'stale-release' }),
    )
  } finally {
    session.clear()
    createMatch.mockRestore()
    lifecycle.mockRestore()
    navigate.mockRestore()
    engine.dispose()
    storage.restore()
  }
})

/** The live engine's answer to a page of an older protocol, which the page's release check missed. */
function stalePageRefusal(engine: BrowserEngine) {
  return spyOn(engine, 'createMatch').mockImplementation(() => {
    engine.dispose()
    return Promise.reject(
      new BrowserEngineFailure(STALE_PAGE_REFUSAL, {
        category: 'runtime',
        operation: 'initialize',
        kind: 'stale-page',
        lastStage: 'worker-online',
      }),
    )
  })
}

it('a page the live engine refuses reloads once and continues the start there', async () => {
  const storage = tabStorage()
  const navigate = spyOn(router, 'reactNavigate').mockImplementation(() => {})
  const lifecycle = spyOn(analytics, 'trackBrowserLifecycle').mockImplementation(() => {})
  const reload = mock((_asked?: boolean) => true)
  const engine = new BrowserEngine(() => {})
  let created = 0
  const createMatch = stalePageRefusal(engine)
  const session = new GreSessionStore(
    null,
    () => {
      created++
      return engine
    },
    { store: greStore, reportFailure, release: { reloadBeforeStart: () => false, reload } },
  )
  try {
    session.startBrowser({ gameType: 'commander', seat1Deck: '99 Island', seat2Deck: '99 Forest' })
    const first = session.config!
    const failure = await session.connectBrowser(first).catch((error: unknown) => error)

    expect(failure).toMatchObject({ name: 'AbortError' })
    expect(reload.mock.calls).toEqual([[]])
    expect(created).toBe(1)
    expect(reportFailure).not.toHaveBeenCalled()
    expect(lifecycle).toHaveBeenCalledWith(
      'failed',
      expect.anything(),
      expect.objectContaining({ reason: 'stale-release', kind: 'stale-page' }),
    )
    expect(session.snapshot()).toMatchObject({
      browserStatus: 'Forge Web was updated. Reloading to start your game…',
      browserError: '',
    })
    const reloaded = new GreSessionStore(undefined, () => engine, {
      store: greStore,
      reportFailure,
      release: { reloadBeforeStart: () => false, reload },
    })
    expect(reloaded.config).toMatchObject({ gameType: 'commander', seat1Deck: '99 Island' })
    expect(reloaded.config!.attemptId).not.toBe(first.attemptId)
  } finally {
    session.clear()
    createMatch.mockRestore()
    lifecycle.mockRestore()
    navigate.mockRestore()
    storage.restore()
  }
})

it('a page refused again after its reload offers one reload, not a restart that is refused too', async () => {
  const storage = tabStorage()
  const navigate = spyOn(router, 'reactNavigate').mockImplementation(() => {})
  const lifecycle = spyOn(analytics, 'trackBrowserLifecycle').mockImplementation(() => {})
  // The tab already reloaded from this revision, so the automatic reload is refused.
  const reload = mock((asked?: boolean) => asked === true)
  const engine = new BrowserEngine(() => {})
  let created = 0
  const createMatch = stalePageRefusal(engine)
  const session = new GreSessionStore(
    null,
    () => {
      created++
      return engine
    },
    { store: greStore, reportFailure, release: { reloadBeforeStart: () => false, reload } },
  )
  try {
    session.startBrowser({ gameType: 'commander', seat1Deck: '99 Island', seat2Deck: '99 Forest' })
    const failure = await session.connectBrowser(session.config!).catch((error: unknown) => error)

    // The start fails with the refusal, which the launch panel answers with Reload page.
    expect(failure).toMatchObject({ diagnostic: { kind: 'stale-page' } })
    expect(created).toBe(1)
    expect(createMatch).toHaveBeenCalledTimes(1)
    expect(session.snapshot()).toMatchObject({
      browserPhase: 'failed',
      browserError: STALE_PAGE_REFUSAL,
    })
    expect(storage.values.has('forge:gre:resumeAfterReload')).toBe(false)

    expect(lifecycle).toHaveBeenCalledWith(
      'failed',
      expect.anything(),
      expect.objectContaining({ reason: 'runtime', kind: 'stale-page' }),
    )
    session.reloadOutdatedPage()
    expect(reload.mock.calls.at(-1)).toEqual([true])
    expect(storage.values.get('forge:gre:resumeAfterReload')).toBe(session.config!.attemptId)
  } finally {
    session.clear()
    createMatch.mockRestore()
    lifecycle.mockRestore()
    navigate.mockRestore()
    storage.restore()
  }
})

it('ends a launch left during its release check as a route-unmount cancellation', async () => {
  const storage = tabStorage()
  const navigate = spyOn(router, 'reactNavigate').mockImplementation(() => {})
  const lifecycle = spyOn(analytics, 'trackBrowserLifecycle').mockImplementation(() => {})
  let releaseChecked: () => void = () => {}
  let created = 0
  const session = new GreSessionStore(
    null,
    () => {
      created++
      return new BrowserEngine(() => {})
    },
    {
      store: greStore,
      reportFailure,
      release: {
        reloadBeforeStart: () =>
          new Promise<boolean>((resolve) => (releaseChecked = () => resolve(true))),
        reload: () => {
          throw new Error('A left launch must not reload')
        },
      },
    },
  )

  try {
    session.startBrowser({
      gameType: 'constructed',
      seat1Deck: '60 Forest',
      seat2Deck: '60 Mountain',
      seed: 42,
    })
    const controller = new AbortController()
    const launch = session.connectBrowser(session.config!, controller.signal)
    controller.abort()

    expect(session.snapshot().browserPhase).toBe('lost')
    expect(lifecycle).toHaveBeenCalledWith(
      'cancelled',
      expect.anything(),
      expect.objectContaining({ reason: 'route-unmount' }),
    )
    releaseChecked()
    expect(await launch.catch((error: unknown) => error)).toMatchObject({ name: 'AbortError' })
    expect(created).toBe(0)
    expect(storage.values.has('forge:gre:resumeAfterReload')).toBe(false)
  } finally {
    session.clear()
    lifecycle.mockRestore()
    navigate.mockRestore()
    storage.restore()
  }
})

it('retires streaming before failure upload when the engine is already disposed', async () => {
  const navigate = spyOn(router, 'reactNavigate').mockImplementation(() => {})
  const session = sessionStore(null)
  const delivery: string[] = []
  let activeHealth = true
  const health = spyOn(greStore, 'reportingContext').mockImplementation(() =>
    activeHealth
      ? {
          match_id: 'retired-match',
          execution: 'browser',
          replay_state: 'failed',
          replay_ack_seq: 7,
          replay_failure: 'http',
          replay_http_status: 503,
        }
      : undefined,
  )
  const reported = reportFailure
  const disconnect = spyOn(greStore, 'disconnect').mockImplementation(() => {
    delivery.push('disconnect')
    activeHealth = false
  })
  const upload = spyOn(greStore, 'uploadBrowserReplay').mockImplementation(async (reason) => {
    delivery.push(reason)
    return true
  })

  try {
    session.startBrowser({
      gameType: 'constructed',
      seat1Deck: '60 Forest',
      seat2Deck: '60 Mountain',
      seed: 42,
    })
    delivery.length = 0
    activeHealth = true
    const engine = new BrowserEngine(() => {})
    engine.dispose()
    const retired = session as unknown as {
      browserEngine: BrowserEngine
      failBrowser(error: Error): Promise<void>
    }
    retired.browserEngine = engine
    await retired.failBrowser(new Error('Recovery timed out'))
    expect(session.snapshot().browserPhase).toBe('failed')
    expect(session.snapshot().browserError).toBe('Recovery timed out')
    expect(delivery).toEqual(['disconnect', 'worker'])
    expect(reported.mock.calls[0]?.[3]).toMatchObject({
      replay_state: 'failed',
      replay_ack_seq: 7,
      replay_failure: 'http',
      replay_http_status: 503,
    })
    expect(greStore.reportingContext()).toBeUndefined()
  } finally {
    health.mockRestore()
    disconnect.mockRestore()
    upload.mockRestore()
    session.clear()
    navigate.mockRestore()
  }
})

it('names the failed command and its exception on the failure event', async () => {
  const navigate = spyOn(router, 'reactNavigate').mockImplementation(() => {})
  const lifecycle = spyOn(analytics, 'trackBrowserLifecycle').mockImplementation(() => {})
  const session = sessionStore(null)

  try {
    session.startBrowser({
      gameType: 'commander',
      seat1Deck: '99 Island',
      seat2Deck: '99 Mountain',
      seed: 42,
    })
    const engine = new BrowserEngine(() => {})
    engine.dispose()
    const retired = session as unknown as {
      browserEngine: BrowserEngine
      failBrowser(error: Error): Promise<void>
    }
    retired.browserEngine = engine
    await retired.failBrowser(
      new BrowserEngineFailure('RuntimeError: table 12 is full\n    at worker.js:1', {
        category: 'runtime',
        operation: 'initialize',
        kind: 'command-error',
        lastStage: 'engine-ready',
      }),
    )

    expect(lifecycle).toHaveBeenCalledWith(
      'failed',
      expect.anything(),
      expect.objectContaining({
        reason: 'runtime',
        operation: 'initialize',
        kind: 'command-error',
        lastStage: 'engine-ready',
        exception: 'RuntimeError',
        crash: 'RuntimeError: table N is full',
      }),
    )
    expect(reportFailure.mock.calls[0]?.[1]).toMatchObject({
      operation: 'initialize',
      kind: 'command-error',
    })
  } finally {
    session.clear()
    lifecycle.mockRestore()
    navigate.mockRestore()
  }
})

it('busy marks hold the board deadline and a long busy wait is tracked', () => {
  const navigate = spyOn(router, 'reactNavigate').mockImplementation(() => {})
  const lifecycle = spyOn(analytics, 'trackBrowserLifecycle').mockImplementation(() => {})
  const session = sessionStore(null)
  const internal = session as unknown as {
    browserWatchdog: { busy(): void; stop(): void } | null
    onBrowserEvent(event: BrowserEngineEvent): void
  }
  try {
    session.startBrowser({
      gameType: 'constructed',
      seat1Deck: '60 Island',
      seat2Deck: '60 Mountain',
      seed: 42,
    })
    let marks = 0
    internal.browserWatchdog = { busy: () => (marks += 1), stop: () => {} }
    internal.onBrowserEvent({ event: 'busy', at: 0 })
    expect(marks).toBe(1)

    // Both sides hold tokens, so totals differ from the player's own counts.
    const held = greStore as unknown as { state: { tables: GreTables; viewerSeatId: number } }
    const card = (instanceId: number, seat: number, token = false) => ({
      instanceId,
      type: token ? GameObjectType.Token : GameObjectType.Card,
      ownerSeatId: seat,
      controllerSeatId: seat,
    })
    held.state = {
      ...held.state,
      viewerSeatId: 1,
      tables: applyGsmToTables(held.state.tables, {
        zones: [{ zoneId: 28, type: ZoneType.Battlefield, objectInstanceIds: [1, 2, 3, 4, 5] }],
        gameObjects: [card(1, 1), card(2, 1, true), card(3, 2, true), card(4, 2, true), card(5, 2)],
      }),
    }
    internal.onBrowserEvent({ event: 'busy-wait', data: { durationMs: 25_000 }, at: 0 })
    internal.onBrowserEvent({ event: 'busy-wait', data: { durationMs: 'long' }, at: 0 })
    const waits = lifecycle.mock.calls.filter(([stage]) => stage === 'busy-wait')
    expect(waits).toHaveLength(1)
    expect(waits[0]![2]).toEqual({ durationMs: 25_000, permanents: 5, tokens: 3 })
  } finally {
    internal.browserWatchdog = null
    session.clear()
    lifecycle.mockRestore()
    navigate.mockRestore()
  }
})

it('tells the player a slow compile can take minutes and reports how long it took', () => {
  const navigate = spyOn(router, 'reactNavigate').mockImplementation(() => {})
  const lifecycle = spyOn(analytics, 'trackBrowserLifecycle').mockImplementation(() => {})
  const session = sessionStore(null)
  const internal = session as unknown as {
    browserPhase: string
    onBrowserEvent(event: BrowserEngineEvent): void
  }
  try {
    session.startBrowser({
      gameType: 'commander',
      seat1Deck: '99 Island',
      seat2Deck: '99 Mountain',
      seed: 42,
    })
    internal.browserPhase = 'preparing'
    internal.onBrowserEvent({ event: 'module-verified', at: 0 })
    expect(session.snapshot().browserStatus).toBe('')
    internal.onBrowserEvent({ event: 'module-compiling', data: { elapsedMs: 10_000 }, at: 0 })
    expect(session.snapshot().browserStatus).toBe(
      'Preparing the rules engine… This can take a few minutes on this device.',
    )
    internal.onBrowserEvent({ event: 'runtime-ready', data: { compileMs: 131_250 }, at: 0 })
    expect(session.snapshot().browserStatus).toBe('')
    const ready = lifecycle.mock.calls.find(([stage]) => stage === 'runtime-ready')!
    expect(ready[2]).toMatchObject({ compileMs: 131_250 })
  } finally {
    lifecycle.mockRestore()
    navigate.mockRestore()
  }
})

it('shows Wasm module progress and reports AI expiries only on their own match', async () => {
  const navigate = spyOn(router, 'reactNavigate').mockImplementation(() => {})
  const lifecycle = spyOn(analytics, 'trackBrowserLifecycle').mockImplementation(() => {})
  const session = sessionStore(null)
  const internal = session as unknown as {
    browserEngine: BrowserEngine
    browserPhase: string
    onBrowserEvent(event: BrowserEngineEvent): void
    failBrowser(error: Error): Promise<void>
  }
  const fail = async () => {
    const engine = new BrowserEngine(() => {})
    engine.dispose()
    internal.browserEngine = engine
    await internal.failBrowser(
      new BrowserEngineFailure('RuntimeError: unreachable', {
        category: 'runtime',
        operation: 'match',
        kind: 'command-error',
        lastStage: 'match-started',
      }),
    )
  }

  try {
    session.startBrowser({
      gameType: 'constructed',
      seat1Deck: '60 Island',
      seat2Deck: '60 Mountain',
      seed: 42,
    })
    internal.browserPhase = 'preparing'
    internal.onBrowserEvent({
      event: 'module-progress',
      data: { loadedBytes: 2_097_152, totalBytes: 15_728_640 },
      at: 0,
    })
    expect(session.snapshot().browserStatus).toBe('')
    expect(session.snapshot().browserProgress).toEqual({
      kind: 'rules',
      done: 2_097_152,
      total: 15_728_640,
    })
    internal.onBrowserEvent({ event: 'module-verified', at: 1 })
    expect(session.snapshot().browserProgress).toBeUndefined()

    // An earlier attempt's expiry does not belong to the next one.
    const earlier = session.config!.matchId!
    internal.onBrowserEvent({
      event: 'ai-timeout',
      data: { decision: 'mulligan', seconds: 15, matchId: earlier },
      at: 0,
    })
    session.startBrowser({
      gameType: 'constructed',
      seat1Deck: '60 Island',
      seat2Deck: '60 Mountain',
      seed: 43,
    })
    await fail()
    expect(lifecycle.mock.calls.at(-1)?.[2]).not.toHaveProperty('aiTimeouts', 1)
    expect(reportFailure.mock.calls.at(-1)?.[1]).not.toHaveProperty('aiTimeouts')

    // Expiries while `start` runs, before the match connects, count for this attempt.
    session.startBrowser({
      gameType: 'constructed',
      seat1Deck: '60 Island',
      seat2Deck: '60 Mountain',
      seed: 44,
    })
    // The replaced match may still report an expiry until it closes; it is not counted.
    internal.onBrowserEvent({
      event: 'ai-timeout',
      data: { decision: 'attack', seconds: 15, matchId: earlier },
      at: 0,
    })
    // A recovery replays decisions already made; their expiries were counted the first time.
    internal.browserPhase = 'recovering'
    internal.onBrowserEvent({
      event: 'ai-timeout',
      data: { decision: 'attack', seconds: 15, matchId: session.config!.matchId },
      at: 0,
    })
    internal.browserPhase = 'preparing'
    onRestart(session)
    for (const decision of ['attack', 'block']) {
      internal.onBrowserEvent({
        event: 'ai-timeout',
        data: { decision, seconds: 15, matchId: session.config!.matchId },
        at: 0,
      })
    }
    await fail()
    expect(lifecycle).toHaveBeenLastCalledWith(
      'failed',
      expect.anything(),
      expect.objectContaining({ aiTimeouts: 2 }),
    )
    expect(reportFailure.mock.calls.at(-1)?.[1]).toMatchObject({ aiTimeouts: 2 })
  } finally {
    session.clear()
    lifecycle.mockRestore()
    navigate.mockRestore()
  }
})

function recoveryClock() {
  let now = 0
  const clock = spyOn(performance, 'now').mockImplementation(() => now)
  const timers: Array<{ id: number; handler: () => void; at: number; cleared: boolean }> = []
  const set = spyOn(globalThis, 'setTimeout').mockImplementation(((
    handler: () => void,
    delay = 0,
  ) => {
    const id = 1_000 + timers.length
    timers.push({ id, handler, at: now + delay, cleared: false })
    return id
  }) as unknown as typeof setTimeout)
  const clear = spyOn(globalThis, 'clearTimeout').mockImplementation(((id: number) => {
    const timer = timers.find((entry) => entry.id === id)
    if (timer) {
      timer.cleared = true
    }
  }) as unknown as typeof clearTimeout)
  return {
    advance(ms: number) {
      now += ms
      for (const timer of timers.slice()) {
        if (!timer.cleared && timer.at <= now) {
          timer.cleared = true
          timer.handler()
        }
      }
    },
    restore() {
      clear.mockRestore()
      set.mockRestore()
      clock.mockRestore()
    },
  }
}

it('a recovery whose engine compiles slowly keeps its budget for the rest', async () => {
  const navigate = spyOn(router, 'reactNavigate').mockImplementation(() => {})
  const clock = recoveryClock()
  let disposed = false
  let rejectLaunch: (error: Error) => void = () => {}
  const engine = {
    createMatch: () =>
      new Promise((_resolve, reject) => {
        rejectLaunch = reject
      }),
    dispose: () => {
      disposed = true
      rejectLaunch(new Error('Browser engine disposed'))
    },
    diagnostics: () => ({ failed: false, disposed }),
  } as unknown as BrowserEngine
  const session = sessionStore(null, () => engine)
  const pending = session as unknown as {
    browserPhase: string
    browserRecovery: ReturnType<BrowserReplayCollector['snapshot']>
    onBrowserEvent(event: BrowserEngineEvent): void
  }
  try {
    session.startBrowser({
      gameType: 'constructed',
      seat1Deck: '60 Forest',
      seat2Deck: '60 Mountain',
      seed: 42,
    })
    pending.browserPhase = 'failed'
    pending.browserRecovery = new BrowserReplayCollector(session.config!).snapshot('failure')
    const recovery = session.recoverBrowser()
    clock.advance(5_000)
    pending.onBrowserEvent({ event: 'module-verified', at: 0 })
    for (let now = 15_000; now <= 205_000; now += 10_000) {
      clock.advance(10_000)
      pending.onBrowserEvent({ event: 'module-compiling', data: { elapsedMs: now }, at: 0 })
    }
    // 200 s of compiling moved the abort from 240 s to 440 s: the one armed timer, set at
    // 205 s, fires 235 s later, and the 240 s one is gone.
    clock.advance(234_999)
    expect(disposed).toBe(false)
    clock.advance(1)
    expect(await recovery).toBe(false)
    expect(session.snapshot().browserError).toBe('Recovery took too long.')
  } finally {
    session.clear()
    clock.restore()
    navigate.mockRestore()
  }
})

it('preserves the recovery timeout reason and diagnostic after abort retires the engine', async () => {
  const navigate = spyOn(router, 'reactNavigate').mockImplementation(() => {})
  const lifecycle = spyOn(analytics, 'trackBrowserLifecycle')
  let disposed = false
  let rejectLaunch: (error: Error) => void = () => {}
  const engine = {
    createMatch: () =>
      new Promise((_resolve, reject) => {
        rejectLaunch = reject
      }),
    dispose: () => {
      disposed = true
      rejectLaunch(new Error('Browser engine disposed'))
    },
    diagnostics: () => ({ failed: false, disposed }),
  } as unknown as BrowserEngine
  const session = sessionStore(null, () => engine)
  try {
    session.startBrowser({
      gameType: 'constructed',
      seat1Deck: '60 Forest',
      seat2Deck: '60 Mountain',
      seed: 42,
    })
    const pending = session as unknown as {
      browserPhase: string
      browserRecovery: ReturnType<BrowserReplayCollector['snapshot']>
      browserRecoveryController: AbortController
    }
    pending.browserPhase = 'failed'
    pending.browserRecovery = new BrowserReplayCollector(session.config!).snapshot('failure')
    const recovery = session.recoverBrowser()
    pending.browserRecoveryController.abort(new Error('Recovery took too long.'))
    expect(await recovery).toBe(false)
    expect(session.snapshot()).toMatchObject({
      browserPhase: 'failed',
      browserError: 'Recovery took too long.',
      browserRecoveryAvailable: false,
      browserRecoveryFailed: true,
    })
    expect(lifecycle).toHaveBeenCalledWith(
      'failed',
      expect.anything(),
      expect.objectContaining({
        reason: 'runtime',
        operation: 'match',
        kind: 'timeout',
      }),
    )
    const failed = session.config!
    expect(await session.playAgain()).toBe(true)
    expect(session.snapshot()).toMatchObject({
      browserPhase: 'idle',
      browserRecoveryFailed: false,
    })
    expect(session.config).toMatchObject({ seat1Deck: '60 Forest', seat2Deck: '60 Mountain' })
    expect(session.config!.matchId).not.toBe(failed.matchId)
  } finally {
    session.clear()
    lifecycle.mockRestore()
    navigate.mockRestore()
  }
})

it('ends an unsupported browser attempt as failed, never as a page-exit cancel', () => {
  const lifecycle = spyOn(analytics, 'trackBrowserLifecycle').mockImplementation(() => {})
  const session = sessionStore(null, () => {
    throw new Error('an unsupported browser must not create an engine')
  })
  try {
    session.startBrowser(
      {
        gameType: 'constructed',
        seat1Deck: '60 Forest',
        seat2Deck: '60 Mountain',
        seed: 42,
      },
      false,
    )
    const attemptId = session.config!.attemptId
    session.rejectUnsupportedBrowser()
    session.rejectUnsupportedBrowser()
    globalThis.dispatchEvent(new Event('pagehide'))
    // pagehide reaches every store an earlier test file left armed; judge only this attempt.
    const own = lifecycle.mock.calls.filter(([, context]) => context.attemptId === attemptId)
    expect(own.map(([stage, , detail]) => [stage, detail?.reason])).toEqual([
      ['attempt', undefined],
      ['failed', 'unsupported'],
    ])
  } finally {
    session.clear()
    lifecycle.mockRestore()
  }
})

it('reports a live match whose page closes or hides, capped, and where Leave left it', async () => {
  const navigate = spyOn(router, 'reactNavigate').mockImplementation(() => {})
  const lifecycle = spyOn(analytics, 'trackBrowserLifecycle').mockImplementation(() => {})
  const hiddenListeners: (() => void)[] = []
  const onHidden = spyOn(attemptVisibility, 'onHidden').mockImplementation((listener) => {
    hiddenListeners.push(listener)
    return () => hiddenListeners.splice(hiddenListeners.indexOf(listener), 1)
  })
  const hide = () => [...hiddenListeners].forEach((listener) => listener())
  const markers = new LiveMatchMarkers(fakeOrigin().page().marker)
  const session = new GreSessionStore(null, undefined, { store: greStore, reportFailure, markers })
  const internal = session as unknown as {
    browserEngine: Pick<BrowserEngine, 'activeOperation' | 'dispose' | 'diagnostics'>
    browserPhase: string
    browserTerminalAttemptId: string
    armBrowserExit(context: analytics.BrowserAnalyticsContext): void
    markLiveMatch(context: analytics.BrowserAnalyticsContext): void
  }
  const board = { ready: true, gameOver: false }
  const weight = {
    peakPermanents: 40,
    peakTokens: 1,
    peakOwnPermanents: 22,
    peakOwnTokens: 1,
    maxWaitMs: 800,
    slowWaits: 0,
  }
  Object.defineProperties(greStore, {
    isBrowserBoardReady: { get: () => board.ready, configurable: true },
    gameOver: { get: () => board.gameOver, configurable: true },
    matchPermanents: { get: () => 19, configurable: true },
    matchBoardWeight: { get: () => weight, configurable: true },
  })
  const exitState = spyOn(greStore, 'matchExitState').mockImplementation(() => ({
    turn: 7,
    hadFirstAction: true,
    waitingOn: 'player',
    idleMs: 42_000,
    prompt: 'targets',
  }))
  const own = (attemptId: string) =>
    lifecycle.mock.calls
      .filter(([, context]) => context.attemptId === attemptId)
      .map(([stage, , detail]) => [stage, detail])
  const exit = (via: string) => [
    'page-exit',
    {
      via,
      turn: 7,
      hadFirstAction: true,
      waitingOn: 'player',
      idleMs: 42_000,
      prompt: 'targets',
      hiddenMs: expect.any(Number),
      hidden: false,
      visibilityAgeMs: expect.any(Number),
      pageAgeMs: expect.any(Number),
      zoomed: true,
      workingOn: 'advice',
      permanents: 19,
      peakPermanents: 40,
      board: weight,
    },
  ]
  try {
    session.startBrowser(
      { gameType: 'constructed', seat1Deck: '60 Forest', seat2Deck: '60 Mountain', seed: 42 },
      false,
    )
    const context = { ...session.config! } as unknown as analytics.BrowserAnalyticsContext
    internal.browserEngine = {
      activeOperation: () => 'advice',
      diagnostics: (() => ({ failed: false })) as BrowserEngine['diagnostics'],
      dispose() {},
    }
    internal.markLiveMatch(context)
    markers.setZoom(context.matchId, true)
    // Hiding a started match before its board is ready is not a page exit.
    internal.browserPhase = 'active'
    board.ready = false
    hide()
    expect(own(context.attemptId).map(([stage]) => stage)).toEqual(['attempt'])
    board.ready = true
    // Switching tabs over and over stops at five `hidden` events for the match.
    for (let n = 0; n < 7; n += 1) {
      hide()
    }
    // The close still reports; a page restored from the back/forward cache and re-armed
    // reports pagehide only once.
    globalThis.dispatchEvent(new Event('pagehide'))
    internal.armBrowserExit(context)
    globalThis.dispatchEvent(new Event('pagehide'))

    expect(own(context.attemptId)).toEqual([
      ['attempt', expect.anything()],
      ...Array.from({ length: 5 }, () => exit('hidden')),
      exit('pagehide'),
    ])
    // Not terminal: the player can come back, or a reload recovers the match and ends it.
    expect(internal.browserTerminalAttemptId).not.toBe(context.attemptId)

    // Leaving afterwards ends the match, with where it stood.
    await session.leave()
    expect(own(context.attemptId).at(-1)).toEqual([
      'left',
      {
        turn: 7,
        hadFirstAction: true,
        waitingOn: 'player',
        idleMs: 42_000,
        prompt: 'targets',
        board: weight,
      },
    ])

    // A finished match sends nothing.
    session.startBrowser(
      { gameType: 'constructed', seat1Deck: '60 Forest', seat2Deck: '60 Mountain', seed: 43 },
      false,
    )
    const finished = session.config!.attemptId!
    internal.browserPhase = 'active'
    board.gameOver = true
    hide()
    globalThis.dispatchEvent(new Event('pagehide'))
    expect(own(finished).map(([stage]) => stage)).toEqual(['attempt'])
  } finally {
    for (const key of ['isBrowserBoardReady', 'gameOver', 'matchPermanents', 'matchBoardWeight']) {
      Reflect.deleteProperty(greStore, key)
    }
    session.clear()
    expect(hiddenListeners).toEqual([])
    exitState.mockRestore()
    onHidden.mockRestore()
    lifecycle.mockRestore()
    navigate.mockRestore()
  }
})

it('marks a recovered match live under its new attempt', async () => {
  const tab = tabStorage()
  const navigate = spyOn(router, 'reactNavigate').mockImplementation(() => {})
  const replay = spyOn(recovery, 'replayBrowserMatch').mockImplementation(() =>
    Promise.resolve(undefined as never),
  )
  const connect = spyOn(greStore, 'connectSource').mockImplementation(() => {})
  const markers = new LiveMatchMarkers(fakeOrigin().page().marker)
  const engine = {
    createMatch: () => Promise.resolve({ matchId: 'browser-recovered' }),
    dispose: () => {},
    diagnostics: () => ({ failed: false, disposed: false }),
  } as unknown as BrowserEngine
  const session = new GreSessionStore(null, () => engine, {
    store: greStore,
    reportFailure,
    markers,
  })
  try {
    session.startBrowser({
      gameType: 'constructed',
      seat1Deck: '60 Forest',
      seat2Deck: '60 Mountain',
      seed: 42,
    })
    const failed = session.config!.attemptId
    const pending = session as unknown as {
      browserPhase: string
      browserRecovery: ReturnType<BrowserReplayCollector['snapshot']>
    }
    pending.browserPhase = 'failed'
    pending.browserRecovery = new BrowserReplayCollector(session.config!).snapshot('failure')
    tab.values.clear()
    const recovering = session.recoverBrowser()
    // A reload before the match plays again has nothing to come back to.
    expect(tab.values.has('forge:gre:lastMatchConfig')).toBe(false)
    expect(await recovering).toBe(true)
    expect(JSON.parse(tab.values.get('forge:gre:lastMatchConfig')!).attemptId).toBe(
      session.config!.attemptId,
    )
    expect(session.config!.attemptId).not.toBe(failed)
    expect(markers.read()).toEqual([
      expect.objectContaining({ attemptId: session.config!.attemptId, gameType: 'constructed' }),
    ])
  } finally {
    session.clear()
    connect.mockRestore()
    replay.mockRestore()
    navigate.mockRestore()
    tab.restore()
  }
})

it('a recovery whose replay diverges ends stopped, with a fresh start that works', async () => {
  const tab = tabStorage()
  const navigate = spyOn(router, 'reactNavigate').mockImplementation(() => {})
  const lifecycle = spyOn(analytics, 'trackBrowserLifecycle')
  const replay = spyOn(recovery, 'replayBrowserMatch').mockImplementation(() =>
    Promise.reject(
      new recovery.BrowserRecoveryError(
        'The recovered decision differs from the saved match.',
        'decision-differs',
      ),
    ),
  )
  let engines = 0
  const session = sessionStore(null, (onEvent) => {
    engines += 1
    let failed = false
    // A live engine: the session ends it, and its own error event moves the session to failed.
    return {
      createMatch: () => Promise.resolve({ matchId: 'browser-recovered' }),
      dispose: () => {},
      diagnostics: () => ({ failed, disposed: false }),
      terminateWithFailure: (error: Error, diagnostic: BrowserFailureDiagnostic) => {
        failed = true
        onEvent({
          event: 'error',
          data: new BrowserEngineFailure(error.message, diagnostic),
          at: 0,
        })
        return Promise.resolve()
      },
    } as unknown as BrowserEngine
  })
  try {
    session.startBrowser({
      gameType: 'constructed',
      seat1Deck: '60 Forest',
      seat2Deck: '60 Mountain',
      seed: 42,
    })
    const pending = session as unknown as {
      browserPhase: string
      browserRecovery: ReturnType<BrowserReplayCollector['snapshot']>
    }
    pending.browserPhase = 'failed'
    pending.browserRecovery = new BrowserReplayCollector(session.config!).snapshot('failure')
    const stopped = session.config!.matchId!
    tab.values.clear()
    expect(await session.recoverBrowser()).toBe(false)
    // The game is stored under the match that stopped; the board's report reads the config.
    expect(session.config!.matchId).toBe(stopped)
    expect(tab.values.has('forge:gre:lastMatchConfig')).toBe(false)
    await Promise.resolve()
    expect(replay).toHaveBeenCalledTimes(1)
    expect(engines).toBe(1)
    expect(session.snapshot()).toMatchObject({
      browserPhase: 'failed',
      browserError: 'The recovered decision differs from the saved match.',
      browserRecoveryAvailable: false,
      browserRecoveryFailed: true,
    })
    // A failed replay, not a start stage.
    const failedCall = lifecycle.mock.calls.find(([phase]) => phase === 'failed')!
    expect(failedCall[1].matchId).toBe(stopped)
    expect(failedCall[2]).toMatchObject({
      operation: 'recovery',
      kind: 'replay-error',
      recoveryReason: 'decision-differs',
    })
    expect(failedCall[2]).not.toHaveProperty('failedStage')
    expect(await session.recoverBrowser()).toBe(false)
    expect(await session.playAgain()).toBe(true)
    expect(session.snapshot()).toMatchObject({ browserPhase: 'idle', browserRecoveryFailed: false })
  } finally {
    session.clear()
    replay.mockRestore()
    lifecycle.mockRestore()
    navigate.mockRestore()
    tab.restore()
  }
})

for (const [thrown, reason] of [
  [
    new recovery.BrowserRecoveryError(
      'The recovered decision differs from the saved match.',
      'decision-differs',
      undefined,
      { found: 'absent', request: 'GroupReq' },
    ),
    'decision-differs',
  ],
  [new Error('Replay setup broke'), 'match-start-failed'],
  // The match started; the replay itself threw.
  [new Error('Replay broke'), 'replay-threw'],
] as const) {
  it(`names a failed recovery replay as recovery, not a worker load (${reason}, failed engine)`, async () => {
    const navigate = spyOn(router, 'reactNavigate').mockImplementation(() => {})
    const lifecycle = spyOn(analytics, 'trackBrowserLifecycle')
    const recoveryEvents = spyOn(analytics, 'trackGameRecovery')
    const replay = spyOn(recovery, 'replayBrowserMatch').mockImplementation(() =>
      Promise.reject(thrown),
    )
    const engine = {
      createMatch: () =>
        reason === 'replay-threw'
          ? Promise.resolve({ matchId: 'browser-recovered' })
          : Promise.reject(thrown),
      dispose: () => {},
      diagnostics: () => ({ failed: true, disposed: false }),
    } as unknown as BrowserEngine
    const session = sessionStore(null, () => engine)
    try {
      session.startBrowser({
        gameType: 'constructed',
        seat1Deck: '60 Forest',
        seat2Deck: '60 Mountain',
        seed: 42,
      })
      const pending = session as unknown as {
        browserPhase: string
        browserRecovery: ReturnType<BrowserReplayCollector['snapshot']>
      }
      pending.browserPhase = 'failed'
      pending.browserRecovery = new BrowserReplayCollector(session.config!).snapshot('failure')
      expect(await session.recoverBrowser()).toBe(false)
      expect(lifecycle).toHaveBeenCalledWith(
        'failed',
        expect.anything(),
        expect.objectContaining({
          reason: 'runtime',
          operation: 'recovery',
          kind: 'replay-error',
          recoveryReason: reason,
        }),
      )
      expect(recoveryEvents).toHaveBeenCalledWith(
        'failed',
        expect.anything(),
        expect.any(Number),
        reason,
        undefined,
        undefined,
        thrown instanceof recovery.BrowserRecoveryError ? thrown.decision : undefined,
      )
    } finally {
      session.clear()
      replay.mockRestore()
      recoveryEvents.mockRestore()
      lifecycle.mockRestore()
      navigate.mockRestore()
    }
  })
}

it('reports an engine failure during recovery only after its diagnostic is captured', async () => {
  const navigate = spyOn(router, 'reactNavigate').mockImplementation(() => {})
  const lifecycle = spyOn(analytics, 'trackBrowserLifecycle')
  const failure = new BrowserEngineFailure('Forge threw', {
    category: 'runtime',
    operation: 'match',
    kind: 'engine-error',
    lastStage: 'match-started',
  })
  let capture: () => void = () => {}
  const captured = new Promise<void>((resolve) => {
    capture = resolve
  })
  const engine = {
    createMatch: () => Promise.reject(failure),
    dispose: () => {},
    diagnostics: () => ({ failed: true, disposed: false }),
    failureCause: () => failure,
    failureCaptured: () => captured,
  } as unknown as BrowserEngine
  const session = sessionStore(null, () => engine)
  try {
    session.startBrowser({
      gameType: 'constructed',
      seat1Deck: '60 Forest',
      seat2Deck: '60 Mountain',
      seed: 42,
    })
    const pending = session as unknown as {
      browserPhase: string
      browserRecovery: ReturnType<BrowserReplayCollector['snapshot']>
    }
    pending.browserPhase = 'failed'
    pending.browserRecovery = new BrowserReplayCollector(session.config!).snapshot('failure')
    const recovery = session.recoverBrowser()
    await Promise.resolve()
    await Promise.resolve()
    expect(lifecycle).not.toHaveBeenCalledWith('failed', expect.anything(), expect.anything())
    capture()
    expect(await recovery).toBe(false)
    expect(lifecycle).toHaveBeenCalledWith(
      'failed',
      expect.anything(),
      expect.objectContaining({ operation: 'match', kind: 'engine-error' }),
    )
  } finally {
    session.clear()
    lifecycle.mockRestore()
    navigate.mockRestore()
  }
})

it('routes synchronous worker construction failure through browser failure recovery', async () => {
  const navigate = spyOn(router, 'reactNavigate').mockImplementation(() => {})
  const session = sessionStore(null, () => {
    throw new Error('Worker construction failed')
  })

  try {
    session.startBrowser({
      gameType: 'constructed',
      seat1Deck: '60 Forest',
      seat2Deck: '60 Mountain',
      seed: 42,
    })
    onRestart(session)

    expect(session.connectBrowser(session.config!)).rejects.toThrow('Worker construction failed')
    expect(session.snapshot()).toMatchObject({
      browserPhase: 'failed',
      browserError: 'Worker construction failed',
    })
  } finally {
    session.clear()
    navigate.mockRestore()
  }
})

it('shows a player the first line of an engine failure, and reports it whole', async () => {
  const navigate = spyOn(router, 'reactNavigate').mockImplementation(() => {})
  // A worker command error as Firefox words it: the error line, then frames without a header.
  const failure =
    'Error: Release asset mismatch: wasm/engine-wasm.wasm.br. Refresh and retry.\n' +
    'loadReleaseAsset@https://forge.example/browser-engine/web/engine-wasm-worker.js:234:11\n' +
    'async*releaseAsset@https://forge.example/browser-engine/web/engine-wasm-worker.js:176:25'
  const session = sessionStore(null, () => {
    throw new Error(failure)
  })
  try {
    session.startBrowser({
      gameType: 'constructed',
      seat1Deck: '60 Forest',
      seat2Deck: '60 Mountain',
      seed: 42,
    })
    onRestart(session)

    expect(session.connectBrowser(session.config!)).rejects.toThrow(failure)
    expect(session.snapshot().browserError).toBe(
      'Release asset mismatch: wasm/engine-wasm.wasm.br. Refresh and retry.',
    )
    expect(reportFailure.mock.calls.at(-1)?.[0]).toMatchObject({ message: failure })
  } finally {
    session.clear()
    navigate.mockRestore()
  }
})

it('keeps a one-line failure, and an exception class that names the failure', () => {
  expect(playerFailureText('The local engine stopped unexpectedly.')).toBe(
    'The local engine stopped unexpectedly.',
  )
  expect(playerFailureText('java.lang.IllegalStateException: no deck\n\tat x')).toBe(
    'java.lang.IllegalStateException: no deck',
  )
})

it('cancels a pending browser launch and ignores its late reply', async () => {
  class PendingWorker {
    onmessage: ((event: MessageEvent<BrowserEngineEvent>) => void) | null = null
    onerror: ((event: ErrorEvent) => void) | null = null
    onmessageerror: (() => void) | null = null
    startId: number | null = null
    terminated = false

    postMessage(command: { type: string; id?: number }): void {
      if (command.type === 'initialize' && command.id != null) {
        queueMicrotask(() => {
          this.onmessage?.({
            data: { event: 'release-ready', data: { releaseId: 'release-1' }, at: 0 },
          } as MessageEvent<BrowserEngineEvent>)
          this.onmessage?.({
            data: { event: 'reply', data: { id: command.id }, at: 0 },
          } as MessageEvent<BrowserEngineEvent>)
        })
      } else if (command.type === 'start' && command.id != null) {
        this.startId = command.id
      }
    }

    terminate(): void {
      this.terminated = true
    }
  }

  const worker = new PendingWorker()
  const attachSource = spyOn(greStore, 'attachSource')
  const navigate = spyOn(router, 'reactNavigate').mockImplementation(() => {})
  const session = sessionStore(
    null,
    (onEvent) =>
      new BrowserEngine(onEvent, () => worker as unknown as Worker, {
        heartbeatIntervalMs: 60_000,
      }),
  )
  const controller = new AbortController()

  try {
    session.startBrowser({
      gameType: 'constructed',
      seat1Deck: '60 Forest',
      seat2Deck: '60 Mountain',
      seed: 42,
    })
    const config = session.config!
    const launch = session.connectBrowser(config, controller.signal)
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(session.config).toBe(config)
    expect(worker.startId).not.toBeNull()
    const lateHandler = worker.onmessage

    controller.abort()
    expect(launch).rejects.toMatchObject({ name: 'Error' })
    expect(worker.terminated).toBe(true)
    expect(session.snapshot().browserPhase).toBe('lost')

    lateHandler?.({
      data: {
        event: 'reply',
        data: { id: worker.startId, result: { matchId: session.config!.matchId } },
        at: 0,
      },
    } as MessageEvent<BrowserEngineEvent>)
    expect(attachSource).not.toHaveBeenCalled()
    expect(greStore.currentMatchId).toBe('')
  } finally {
    session.clear()
    attachSource.mockRestore()
    navigate.mockRestore()
  }
})

it('records cancellation while browser startup is still pending', async () => {
  const events: Array<{ name: string; data?: Record<string, unknown> }> = []
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      sessionStorage: { getItem: () => null },
      umami: {
        identify: () => undefined,
        track: (name: string, data?: Record<string, unknown>) => events.push({ name, data }),
      },
    },
  })
  const navigate = spyOn(router, 'reactNavigate').mockImplementation(() => {})
  let rejectLaunch!: (reason: unknown) => void
  const pending = new Promise<never>((_resolve, reject) => {
    rejectLaunch = reject
  })
  const engine = {
    createMatch: () => pending,
    dispose: () => rejectLaunch(new DOMException('Browser launch aborted', 'AbortError')),
  } as unknown as BrowserEngine
  const session = sessionStore(null, () => engine)
  const controller = new AbortController()

  try {
    session.startBrowser({
      gameType: 'constructed',
      seat1Deck: '60 Forest',
      seat2Deck: '60 Mountain',
      seed: 42,
    })
    const launch = session.connectBrowser(session.config!, controller.signal)
    controller.abort()

    expect(launch).rejects.toMatchObject({ name: 'AbortError' })
    expect(
      events
        .filter(({ name }) => name === 'browser-lifecycle')
        .map(({ data }) => ({ stage: data?.['stage'], reason: data?.['reason'] })),
    ).toEqual([
      { stage: 'attempt', reason: undefined },
      { stage: 'cancelled', reason: 'route-unmount' },
    ])
  } finally {
    session.clear()
    navigate.mockRestore()
    if (previousWindow) {
      Object.defineProperty(globalThis, 'window', previousWindow)
    } else {
      Reflect.deleteProperty(globalThis, 'window')
    }
  }
})

it('restores a refreshed browser match as lost when the browser cannot save matches', () => {
  const previousStorage = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage')
  Object.defineProperty(globalThis, 'sessionStorage', {
    configurable: true,
    value: {
      removeItem: () => {},
      getItem: () =>
        JSON.stringify({
          execution: 'browser',
          attemptId: 'attempt-before-refresh',
          matchId: 'browser-before-refresh',
          engineBuild: 'engine-a',
          gameType: 'constructed',
          seat1Deck: '60 Forest',
          seat2Deck: '60 Mountain',
          seed: 42,
        }),
    },
  })
  try {
    const restored = sessionStore()

    expect(restored.snapshot()).toMatchObject({
      browserPhase: 'lost',
      config: { execution: 'browser', matchId: 'browser-before-refresh' },
    })
  } finally {
    if (previousStorage) {
      Object.defineProperty(globalThis, 'sessionStorage', previousStorage)
    } else {
      Reflect.deleteProperty(globalThis, 'sessionStorage')
    }
  }
})

it('course startup and refresh retry locally with the same receipt, while completed play returns to the course', async () => {
  const previousStorage = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage')
  const values = new Map<string, string>()
  Object.defineProperty(globalThis, 'sessionStorage', {
    configurable: true,
    value: {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
      removeItem: (key: string) => values.delete(key),
    },
  })
  const navigate = spyOn(router, 'reactNavigate').mockImplementation(() => {})
  try {
    for (const failure of ['startup', 'refresh']) {
      const session = sessionStore(null, () => {
        throw new Error('Worker unavailable')
      })
      session.startBrowser(
        {
          gameType: 'draft',
          courseEvent: 'QuickDraft_FDN_20260223',
          courseGame: 0,
          seat1Deck: '40 Mountain',
          seat2Deck: '40 Forest',
          returnPath: '/play/limited',
          seed: 42,
        },
        false,
      )
      const first = session.config!
      if (failure === 'startup') {
        onRestart(session)
        expect(
          await session.connectBrowser(session.config!).catch((error: unknown) => error),
        ).toMatchObject({
          message: 'Worker unavailable',
        })
        expect(session.snapshot().browserPhase).toBe('failed')
      } else {
        session.reload()
        expect(session.snapshot().browserPhase).toBe('lost')
      }
      expect(await session.playAgain()).toBe(true)
      expect(session.config).toMatchObject({
        courseEvent: 'QuickDraft_FDN_20260223',
        courseGame: 0,
        seat1Deck: '40 Mountain',
        seat2Deck: '40 Forest',
      })
      expect(session.config!.matchId).not.toBe(first.matchId)
      expect(session.snapshot().browserPhase).toBe('idle')
      Object.defineProperty(greStore, 'gameOver', { configurable: true, value: true })
      try {
        expect(await session.playAgain()).toBe(true)
        expect(session.config).toBeNull()
        expect(navigate).toHaveBeenLastCalledWith('/play/limited?mode=draft', false)
      } finally {
        Reflect.deleteProperty(greStore, 'gameOver')
      }
    }
  } finally {
    navigate.mockRestore()
    if (previousStorage) {
      Object.defineProperty(globalThis, 'sessionStorage', previousStorage)
    } else {
      Reflect.deleteProperty(globalThis, 'sessionStorage')
    }
  }
})

it('checks decklists in the engine the next browser match reuses', async () => {
  const navigate = spyOn(router, 'reactNavigate').mockImplementation(() => {})
  const calls: string[] = []
  const engine = {
    checkDecklist: async (text: string) => {
      calls.push(`check ${text}`)
      return { mainboard: [], sideboard: [], commandZone: [], errors: [] }
    },
    createMatch: async () => {
      calls.push('match')
      throw new Error('stop after launch')
    },
    diagnostics: () => ({ failed: false, disposed: false }),
    terminateWithFailure: async () => {},
    dispose: () => {},
  }
  let created = 0
  const session = sessionStore(null, () => {
    created++
    return engine as unknown as BrowserEngine
  })
  try {
    await session.checkDecklist('60 Forest', 'constructed', false)
    await session.checkDecklist('60 Mountain', 'constructed', false)
    session.startBrowser({
      gameType: 'constructed',
      seat1Deck: '60 Forest',
      seat2Deck: '60 Mountain',
      seed: 42,
    })
    await session.connectBrowser(session.config!).catch(() => undefined)
    expect(created).toBe(1)
    expect(calls).toEqual(['check 60 Forest', 'check 60 Mountain', 'match'])
  } finally {
    session.clear()
    navigate.mockRestore()
  }
})

it('a deck check asks for a reload of an older page only when its engine failed', async () => {
  const pageFailed = spyOn(liveRelease, 'pageFailed').mockResolvedValue()
  let failed = false
  const session = sessionStore(null, (onEvent) => {
    const engine = {
      checkDecklist: async () => {
        if (failed) {
          // A real engine reports its failure before the command rejects.
          onEvent({ event: 'error', data: new Error('refused') } as unknown as BrowserEngineEvent)
        }
        throw new Error('refused')
      },
      diagnostics: () => ({ failed, disposed: false }),
      dispose: () => {},
    }
    return engine as unknown as BrowserEngine
  })
  try {
    await session.checkDecklist('60 Forest', 'constructed', false).catch(() => {})
    expect(pageFailed).not.toHaveBeenCalled()
    failed = true
    await session.checkDecklist('60 Forest', 'constructed', false).catch(() => {})
    expect(pageFailed).toHaveBeenCalledTimes(1)
  } finally {
    session.clear()
    pageFailed.mockRestore()
  }
})

it('gives every launched match its own identity, so each replay journal has one writer', async () => {
  class LaunchWorker {
    onmessage: ((event: MessageEvent<BrowserEngineEvent>) => void) | null = null
    onerror: ((event: ErrorEvent) => void) | null = null
    onmessageerror: (() => void) | null = null
    starts: string[] = []
    rejectStarts = false

    postMessage(command: { type: string; id?: number; [key: string]: unknown }): void {
      if (command.type === 'start') {
        this.starts.push(String(command['matchId']))
      }
      if (command.type === 'start' && this.rejectStarts) {
        queueMicrotask(() =>
          this.emit({ event: 'reply', data: { id: command.id, error: 'Start rejected' }, at: 0 }),
        )
        return
      }
      if (command.type === 'failure-diagnostic') {
        queueMicrotask(() =>
          this.emit({ event: 'failure-diagnostic', data: { runtime: 'available' }, at: 0 }),
        )
        return
      }
      if (command.id == null) {
        return
      }
      const result = command.type === 'start' ? { matchId: command['matchId'] } : undefined
      queueMicrotask(() =>
        this.onmessage?.({
          data: { event: 'reply', data: { id: command.id, result }, at: 0 },
        } as MessageEvent<BrowserEngineEvent>),
      )
    }

    emit(event: BrowserEngineEvent): void {
      this.onmessage?.({ data: event } as MessageEvent<BrowserEngineEvent>)
    }

    terminate(): void {}
  }

  const navigate = spyOn(router, 'reactNavigate').mockImplementation(() => {})
  const lifecycle = spyOn(analytics, 'trackBrowserLifecycle').mockImplementation(() => {})
  const tab = tabStorage()
  const worker = new LaunchWorker()
  const saved = new MemorySavedMatches()
  greStore = offlineGreStore({ savedMatches: saved })
  const session = new GreSessionStore(
    null,
    (onEvent) =>
      new BrowserEngine(onEvent, () => worker as unknown as Worker, {
        heartbeatIntervalMs: 60_000,
      }),
    {
      store: greStore,
      reportFailure,
      saved,
      release: { reloadBeforeStart: () => false, reload: () => true },
    },
  )
  try {
    session.startBrowser({
      gameType: 'commander',
      seat1Deck: '99 Island\nCommander\n1 Empress Galina',
      seat2Deck: '99 Mountain\nCommander\n1 Zo-Zu the Punisher',
      seed: 42,
    })
    const launched = session.config!
    const matchId = await session.connectBrowser(launched)
    session.recordMatchId(matchId)

    // Leaving the match route and returning mounts the match view again with the same config.
    expect(await session.connectBrowser(session.config!)).toBe(matchId)
    expect(worker.starts).toEqual([matchId])
    expect(greStore.currentMatchId).toBe(matchId)
    expect(session.snapshot().browserPhase).toBe('active')
    expect(tab.values.has('forge:gre:lastMatchConfig')).toBe(true)

    await greStore.saver.settled()
    const before = await saved.load()
    expect(before?.config.matchId).toBe(matchId)
    worker.emit({ event: 'error', data: 'The local engine failed.', at: 0 })
    await Bun.sleep(0)
    expect(session.snapshot().browserPhase).toBe('failed')
    await greStore.saver.settled()
    // This worker cannot replay the game, so the crash's one retry is spent and the save kept.
    expect(await saved.load()).toEqual({ ...before!, crashRetried: true })
    expect(tab.values.has('forge:gre:lastMatchConfig')).toBe(true)

    // Remounting preserves the stopped game; only Start again starts a fresh one.
    const launchKey = session.snapshot().launchKey
    expect(
      await session.connectBrowser(session.config!).catch((error: unknown) => error),
    ).toMatchObject({ name: 'AbortError' })
    expect(session.snapshot().launchKey).toBe(launchKey)
    expect(session.config!.matchId).toBe(matchId)
    await session.playAgain()
    const relaunch = session.config!
    expect(relaunch.attemptId).not.toBe(launched.attemptId)
    expect(relaunch.matchId).not.toBe(matchId)
    expect(session.snapshot().launchKey).toBe(launchKey + 1)
    expect(lifecycle).toHaveBeenCalledWith(
      'retry',
      expect.objectContaining({ attemptId: relaunch.attemptId }),
      expect.anything(),
    )

    // A failed relaunch restarts once, then is reported under its own attempt.
    worker.rejectStarts = true
    expect(await session.connectBrowser(relaunch).catch((error: unknown) => error)).toMatchObject({
      name: 'AbortError',
    })
    expect(session.config).toMatchObject({ attemptId: relaunch.attemptId, autoRetry: true })
    expect(await session.connectBrowser(session.config!).catch((e: unknown) => e)).toBeInstanceOf(
      Error,
    )
    // The crash's retry started the first match a second time.
    expect(worker.starts).toEqual([matchId, matchId, relaunch.matchId!, relaunch.matchId!])
    expect(session.snapshot().browserPhase).toBe('failed')
    expect(lifecycle).toHaveBeenCalledWith(
      'failed',
      expect.objectContaining({ attemptId: relaunch.attemptId }),
      expect.anything(),
    )
  } finally {
    tab.restore()
    session.clear()
    navigate.mockRestore()
    lifecycle.mockRestore()
  }
})

it('offers recovery after a failure, also before the first decision', async () => {
  const navigate = spyOn(router, 'reactNavigate').mockImplementation(() => {})
  const config = { execution: 'browser' as const, gameType: 'commander' as const, matchId: 'm' }
  const handshake = new BrowserReplayCollector({ ...config, engineBuild: 'engine' })
  for (const bytes of await buildBootstrapMessages('m', 1)) {
    handshake.outgoing(bytes)
  }
  const decided = new BrowserReplayCollector({ ...config, engineBuild: 'engine' })
  for (const bytes of await buildBootstrapMessages('m', 1)) {
    decided.outgoing(bytes)
  }
  decided.outgoing(await buildGreWrapper({ type: 15, gameStateId: 3, respId: 7 }))
  const snapshot = spyOn(greStore, 'browserReplaySnapshot')
  try {
    for (const [journal, available] of [
      [handshake, true],
      [decided, true],
    ] as const) {
      snapshot.mockReturnValue(journal.snapshot('failure'))
      const session = sessionStore(config)
      const internal = session as unknown as {
        browserEngine: BrowserEngine
        browserPhase: string
        failBrowser(error: Error): Promise<void>
      }
      const engine = new BrowserEngine(() => {})
      engine.dispose()
      internal.browserEngine = engine
      internal.browserPhase = 'active'
      await internal.failBrowser(new Error('Playback projection terminated'))
      expect(session.snapshot()).toMatchObject({
        browserPhase: 'failed',
        browserRecoveryAvailable: available,
      })
      session.clear()
    }
  } finally {
    snapshot.mockRestore()
    navigate.mockRestore()
  }
})

it.each<[string, (session: GreSessionStore) => Promise<unknown>]>([
  ['Start again', (session) => session.playAgain()],
  ['another game', (session) => Promise.resolve(session.startBrowser({ gameType: 'constructed' }))],
])('warms an engine for Recover after a failure, and %s disposes it', async (_name, startNext) => {
  const navigate = spyOn(router, 'reactNavigate').mockImplementation(() => {})
  const config = { execution: 'browser' as const, gameType: 'constructed' as const, matchId: 'm' }
  const journal = new BrowserReplayCollector({ ...config, engineBuild: 'engine' })
  for (const bytes of await buildBootstrapMessages('m', 1)) {
    journal.outgoing(bytes)
  }
  const snapshot = spyOn(greStore, 'browserReplaySnapshot').mockReturnValue(
    journal.snapshot('failure'),
  )
  const warmed: { disposed: boolean }[] = []
  const session = sessionStore(config, () => {
    const engine = {
      disposed: false,
      catalogVersion: () => Promise.resolve('catalog'),
      dispose: () => {
        engine.disposed = true
      },
    }
    warmed.push(engine)
    return engine as unknown as BrowserEngine
  })
  try {
    const internal = session as unknown as {
      browserEngine: BrowserEngine
      browserPhase: string
      recoveryEngine: unknown
      failBrowser(error: Error): Promise<void>
    }
    const failed = new BrowserEngine(() => {})
    failed.dispose()
    internal.browserEngine = failed
    internal.browserPhase = 'active'
    await internal.failBrowser(new Error('Playback projection terminated'))
    // One engine starts while the player reads the stopped panel.
    expect(warmed).toHaveLength(1)
    expect(internal.recoveryEngine).toBe(warmed[0])
    expect(warmed[0]!.disposed).toBe(false)

    await startNext(session)
    expect(warmed[0]!.disposed).toBe(true)
    expect(internal.recoveryEngine).toBeNull()
  } finally {
    session.clear()
    snapshot.mockRestore()
    navigate.mockRestore()
  }
})

const savedAnswer = await buildGreWrapper({ type: 15, respId: 11, gameStateId: 9 })

describe('resuming a saved browser match', () => {
  const config = {
    execution: 'browser' as const,
    attemptId: 'attempt-saved',
    matchId: 'browser-saved',
    gameType: 'constructed' as const,
    seat1Deck: '60 Forest',
    seat2Deck: '60 Mountain',
    seed: 42,
    engineBuild: 'engine-a',
  }
  const savedMatch = (overrides: Partial<SavedMatch> = {}): SavedMatch => ({
    attemptId: config.attemptId,
    config,
    startedAt: Date.now(),
    savedAt: Date.now(),
    turn: 3,
    checkpoint: null,
    inputs: [savedAnswer],
    ...overrides,
  })
  let previousStorage: PropertyDescriptor | undefined
  let previousLocalStorage: PropertyDescriptor | undefined
  let path = '/match/constructed'
  const spies: { mockRestore(): void }[] = []

  beforeEach(() => {
    path = '/match/constructed'
    Object.defineProperty(globalThis, 'location', {
      configurable: true,
      get: () => ({ pathname: path }),
    })
    previousStorage = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage')
    previousLocalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
    const local = new Map<string, string>()
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: (key: string) => local.get(key) ?? null,
        setItem: (key: string, value: string) => local.set(key, value),
        removeItem: (key: string) => local.delete(key),
      },
    })
    Object.defineProperty(globalThis, 'sessionStorage', {
      configurable: true,
      value: { removeItem: () => {}, setItem: () => {}, getItem: () => JSON.stringify(config) },
    })
  })
  afterEach(() => {
    spies.splice(0).forEach((spy) => spy.mockRestore())
    Reflect.deleteProperty(globalThis, 'location')
    if (previousStorage) {
      Object.defineProperty(globalThis, 'sessionStorage', previousStorage)
    } else {
      Reflect.deleteProperty(globalThis, 'sessionStorage')
    }
    if (previousLocalStorage) {
      Object.defineProperty(globalThis, 'localStorage', previousLocalStorage)
    } else {
      Reflect.deleteProperty(globalThis, 'localStorage')
    }
  })

  /** This tab's config is `stored`; returns what the tab holds. */
  function tab(stored: object) {
    const { values } = tabStorage()
    values.set('forge:gre:lastMatchConfig', JSON.stringify(stored))
    return values
  }

  it('opening and leaving a linked position preserves the other game and its tab config', async () => {
    path = '/play/position'
    const values = tab(config)
    const saved = new MemorySavedMatches()
    const original = savedMatch()
    saved.saved = original
    const session = reloaded(saved)
    expect(session.config).toBeNull()
    session.startBrowser(
      {
        gameType: 'puzzle',
        challengeId: 'linked-position',
        puzzleText: 'opening',
        privateMatch: true,
      },
      false,
    )
    expect(session.config?.challengeId).toBe('linked-position')
    expect(browserContext(session.config)).toBeNull()
    session.clear()
    expect(await saved.load()).toEqual(original)
    expect(values.get('forge:gre:lastMatchConfig')).toBe(JSON.stringify(config))
  })

  it('a page reloaded before its match existed starts the same game again', async () => {
    const lifecycle = spyOn(analytics, 'trackBrowserLifecycle')
    const resume = spyOn(analytics, 'trackGameResume')
    const connect = spyOn(greStore, 'connectSource').mockImplementation(() => {})
    spies.push(lifecycle, resume, connect)
    const { engineBuild: _build, ...loading } = config
    const values = tab({ ...loading, autoRetry: true })
    const session = reloaded(new MemorySavedMatches())

    expect(session.snapshot()).toMatchObject({ browserPhase: 'idle', browserStatus: '' })
    expect(session.config).toMatchObject({ seat1Deck: '60 Forest', seed: 42 })
    expect(session.config!.attemptId).not.toBe('attempt-saved')
    expect(JSON.parse(values.get('forge:gre:lastMatchConfig')!).attemptId).toBe(
      session.config!.attemptId,
    )
    await session.connectBrowser(session.config!)
    expect(lifecycle).toHaveBeenCalledWith(
      'retry',
      expect.objectContaining({ attemptId: session.config!.attemptId }),
      expect.objectContaining({ reason: 'reload' }),
    )
    expect(resume).not.toHaveBeenCalled()
    session.clear()
  })

  it('a page that dies twice before its match exists is not started a third time', () => {
    const lifecycle = spyOn(analytics, 'trackBrowserLifecycle')
    spies.push(lifecycle)
    const { engineBuild: _build, ...loading } = config
    const values = tab(loading)
    // Each page is dropped without a pagehide, as a killed one is.
    const second = reloaded(new MemorySavedMatches())
    expect(second.snapshot().browserPhase).toBe('idle')
    const third = reloaded(new MemorySavedMatches())
    expect(third.config).toBeNull()
    expect(values.has('forge:gre:lastMatchConfig')).toBe(false)
    expect(values.get('forge:gre:unavailable')).toBe('not-started')
    expect(lifecycle.mock.calls).toEqual([
      [
        'retry-stopped',
        expect.objectContaining({ attemptId: second.config!.attemptId }),
        { reason: 'reload' },
      ],
    ])
  })

  it('a puzzle route that starts the reloaded puzzle itself counts the same reload', () => {
    path = '/challenge/growth-curve-v1'
    const { engineBuild: _build, ...loading } = config
    const puzzle = { ...loading, gameType: 'puzzle' as const, challengeId: 'growth-curve-v1' }
    tab(puzzle)
    const second = reloaded(new MemorySavedMatches())
    second.startBrowser({ gameType: 'puzzle', challengeId: 'growth-curve-v1' }, false)
    expect(reloaded(new MemorySavedMatches()).config).toBeNull()
    second.clear()
  })

  it('a release reload neither spends nor resets the one reload start', () => {
    const { engineBuild: _build, ...loading } = config
    const values = tab(loading)
    values.set('forge:gre:resumeAfterReload', config.attemptId)
    const released = reloaded(new MemorySavedMatches())
    expect(released.config).not.toHaveProperty('reloadStarted')

    const second = reloaded(new MemorySavedMatches())
    values.set('forge:gre:resumeAfterReload', second.config!.attemptId!)
    expect(reloaded(new MemorySavedMatches()).config).toMatchObject({ reloadStarted: true })
    expect(reloaded(new MemorySavedMatches()).config).toBeNull()
  })

  it('a match that exists, or a new launch, may start by reload again', async () => {
    const connect = spyOn(greStore, 'connectSource').mockImplementation(() => {})
    spies.push(connect)
    const { engineBuild: _build, ...loading } = config
    const values = tab({ ...loading, reloadStarted: undefined })
    const session = reloaded(new MemorySavedMatches())
    const stored = () => JSON.parse(values.get('forge:gre:lastMatchConfig')!)
    expect(stored()).toMatchObject({ reloadStarted: true })
    await session.connectBrowser(session.config!)
    expect(stored()).toMatchObject({ engineBuild: 'engine-a' })
    expect(stored()).not.toHaveProperty('reloadStarted')

    session.start({ ...loading, reloadStarted: true }, false)
    expect(stored()).not.toHaveProperty('reloadStarted')
    session.clear()
  })

  it('Play again is a start until its own match exists', async () => {
    const values = tab({})
    const session = new GreSessionStore(config, undefined, { store: greStore, saved: null })
    await session.playAgain()
    expect(JSON.parse(values.get('forge:gre:lastMatchConfig')!)).not.toHaveProperty('engineBuild')
    session.clear()
  })

  it('says it is resuming only once the saved match is found', async () => {
    const navigate = spyOn(router, 'reactNavigate').mockImplementation(() => {})
    spies.push(navigate)
    const values = tab(config)
    const session = reloaded(new MemorySavedMatches())
    const statuses = [session.snapshot().browserStatus]
    session.subscribe(() => statuses.push(session.snapshot().browserStatus))
    await settle(session)
    expect(statuses.every((status) => status === '')).toBe(true)
    // The start screen says the game is gone.
    expect(values.get('forge:gre:unavailable')).toBe('unavailable')
  })

  it('leaves no late notice when the player is already on the setup page', async () => {
    const navigate = spyOn(router, 'reactNavigate').mockImplementation(() => {})
    spies.push(navigate)
    const values = tab(config)
    const session = reloaded(new MemorySavedMatches())
    path = '/play/game'
    await settle(session)
    expect(values.has('forge:gre:unavailable')).toBe(false)
  })

  it('leaves a puzzle that cannot resume without starting it again', async () => {
    const navigate = spyOn(router, 'reactNavigate').mockImplementation(() => {})
    spies.push(navigate)
    path = '/challenge/puzzle-1'
    const values = tab({
      ...config,
      gameType: 'puzzle',
      challengeId: 'puzzle-1',
      puzzleText: '[x]',
    })
    const session = reloaded(new MemorySavedMatches())
    await settle(session)
    expect(values.has('forge:gre:lastMatchConfig')).toBe(false)
    expect(navigate).toHaveBeenLastCalledWith('/play/game', true)
    session.clear()
  })

  const openSource = () => ({ isOpen: true, interrupted: new AbortController().signal })
  const replayed = () => ({
    collector: new BrowserReplayCollector(config),
    batches: [],
    frames: new FrameChain(),
    request: null,
    history: [],
    checkpoint: null,
  })

  function reloaded(
    saved: MemorySavedMatches,
    releaseId = 'engine-a',
    release?: LiveRelease,
    crossBuildResume = false,
  ) {
    const engine = {
      releaseId,
      createMatch: () => Promise.resolve({ matchId: config.matchId, source: openSource() }),
      dispose: () => {},
      diagnostics: () => ({ failed: false, disposed: false }),
      fetchCardMeta: () => Promise.resolve(new Map()),
    } as unknown as BrowserEngine
    return new GreSessionStore(undefined, () => engine, {
      store: greStore,
      reportFailure,
      markers: new LiveMatchMarkers(fakeOrigin().page().marker),
      saved,
      releases: releasesWith(async () => releaseId),
      crossBuildResume,
      ...(release && { release }),
    })
  }

  async function settle(session: GreSessionStore) {
    for (let i = 0; i < 50 && session.snapshot().browserPhase === 'recovering'; i++) {
      await new Promise((resolve) => setTimeout(resolve, 0))
    }
  }

  it.each([
    ['/match/constructed', config],
    ['/match/puzzle', { ...config, gameType: 'puzzle', challengeId: 'growth-curve-v1' }],
    [
      '/challenge/growth-curve-v1',
      { ...config, gameType: 'puzzle', challengeId: 'growth-curve-v1' },
    ],
  ] as const)('a reload at %s resumes the saved match', async (route, start) => {
    path = route
    tab(start)
    const resume = spyOn(analytics, 'trackGameResume')
    const replay = spyOn(recovery, 'replayBrowserMatch').mockResolvedValue(replayed())
    const connect = spyOn(greStore, 'connectSource').mockImplementation(() => {})
    spies.push(resume, replay, connect)
    const saved = new MemorySavedMatches()
    saved.saved = savedMatch({ config: start })
    const session = reloaded(saved)
    expect(session.snapshot()).toMatchObject({ browserPhase: 'recovering' })
    await settle(session)

    expect(session.snapshot()).toMatchObject({
      browserPhase: 'active',
      config: { attemptId: saved.saved?.attemptId, matchId: 'browser-saved' },
    })
    expect(saved.saved?.attemptId).not.toBe('attempt-saved')
    expect(connect).toHaveBeenCalledTimes(1)
    expect(resume.mock.calls.map(([outcome, , detail]) => [outcome, detail?.via])).toEqual([
      ['started', 'reload'],
      ['resumed', 'reload'],
    ])
    session.clear()
  })

  describe('when reopening keeps failing', () => {
    /** Spies on one match whose replay never ends, as when the browser kills the page during it. */
    function dying() {
      const resume = spyOn(analytics, 'trackGameResume').mockImplementation(() => {})
      const navigate = spyOn(router, 'reactNavigate').mockImplementation(() => {})
      const connect = spyOn(greStore, 'connectSource').mockImplementation(() => {})
      const replay = spyOn(recovery, 'replayBrowserMatch').mockImplementation(
        (_engine, _match, _config, _plan, _signal, onProgress) => {
          onProgress?.(3, 26)
          return new Promise(() => {})
        },
      )
      spies.push(resume, navigate, connect, replay)
      const saved = new MemorySavedMatches()
      saved.saved = savedMatch({
        checkpoint: {
          inputCount: 0,
          request: {},
          stateId: 1,
          fingerprint: JSON.stringify({
            board: {
              players: [1, 2, 3, 4],
              battlefield: [5, 6],
              opponentBattlefield: [7],
              seatBoards: [{ battlefield: [5, 6] }, { battlefield: [7] }, { battlefield: [8, 9] }],
            },
          }),
        },
      })
      const load = async () => {
        tab(config)
        const session = reloaded(saved)
        await new Promise((resolve) => setTimeout(resolve, 20))
        return session
      }
      const events = () =>
        resume.mock.calls.splice(0).map(([outcome, , detail]) => ({ outcome, ...detail }))
      return { saved, replay, load, events }
    }

    it('stops the third page load, keeps the save and offers Try again', async () => {
      const f = dying()
      const original = structuredClone(f.saved.saved)
      const given = (answer: GateAnswer) =>
        new GateAnswers<GateName>(new Map([['match_copies_2', { on: false, sent: answer }]]))
      const gates = spyOn(featureGates, 'forGame').mockReturnValue(given('on'))
      spies.push(gates)
      await f.load()
      expect(f.events()).toEqual([
        expect.objectContaining({ outcome: 'started', reopened: 0, players: 4, boardObjects: 5 }),
      ])
      // The page that finds the dead one tells what that one was given.
      gates.mockReturnValue(given('off'))
      await f.load()
      expect(f.events()).toEqual([
        expect.objectContaining({
          outcome: 'unfinished',
          gate: { gate_match_copies_2: 'on' },
          via: 'reload',
          reason: 'page-died',
          reopened: 0,
          step: 'replay',
          inputsDone: 3,
        }),
        expect.objectContaining({
          outcome: 'started',
          reopened: 1,
          pageDied: true,
          gate: { gate_match_copies_2: 'off' },
        }),
      ])
      const third = await f.load()
      expect(f.replay).toHaveBeenCalledTimes(2)
      expect(f.events()).toEqual([
        expect.objectContaining({ outcome: 'unfinished', reopened: 1 }),
        expect.objectContaining({ outcome: 'failed', reason: 'retries-stopped', reopened: 2 }),
      ])
      expect(third.snapshot().browserPhase).toBe('idle')
      expect(f.saved.saved).toEqual(original)
      expect(await third.resumeOffer()).toMatchObject({ status: 'retry' })
    })

    it('a failed reopening says how far it got and what the replay found', async () => {
      const f = dying()
      const decision = { found: 'changed' as const, request: 'GroupReq' }
      f.replay.mockImplementation((_engine, _match, _config, _plan, _signal, onProgress) => {
        onProgress?.(3, 26)
        return Promise.reject(
          new recovery.BrowserRecoveryError('Differs', 'decision-differs', undefined, decision),
        )
      })
      await f.load()
      expect(f.events().at(-1)).toMatchObject({
        outcome: 'failed',
        reason: 'decision-differs',
        decision,
        step: 'replay',
        inputsDone: 3,
      })
    })

    it('a reopening that works starts the count again', async () => {
      const f = dying()
      await f.load()
      const died = f.replay.getMockImplementation()!
      f.replay.mockImplementation(async () => replayed())
      await f.load()
      f.saved.saved = savedMatch()
      f.replay.mockImplementation(died)
      f.replay.mockClear()
      await f.load()
      await f.load()
      expect(f.replay).toHaveBeenCalledTimes(2)
    })
  })

  describe('on a page of another release than the one that saved the match', () => {
    const start = { ...config, frontendBuild: 'bbbbbbb' }

    /** One page load of the tab on `revision`, while the site says `live`. */
    function load(saved: MemorySavedMatches, revision: string, live: string | null) {
      let reloads = 0
      const started: string[] = []
      const resume = spyOn(analytics, 'trackGameResume').mockImplementation((outcome) => {
        started.push(outcome)
      })
      const replay = spyOn(recovery, 'replayBrowserMatch').mockResolvedValue(replayed())
      const connect = spyOn(greStore, 'connectSource').mockImplementation(() => {})
      const navigate = spyOn(router, 'reactNavigate').mockImplementation(() => {})
      spies.push(resume, replay, connect, navigate)
      const release = new LiveRelease({
        revision,
        fetchVersion: () =>
          live ? Promise.resolve({ revision: live }) : Promise.reject(new Error('offline')),
        now: () => 0,
        storage: () => sessionStorage,
        reload: () => reloads++,
      })
      const session = reloaded(saved, 'engine-a', release)
      return { session, release, started, reloads: () => reloads }
    }

    const wait = () => new Promise((resolve) => setTimeout(resolve, 20))

    it('an old page moves onto the live release first and leaves the save alone', async () => {
      const values = tab(start)
      const saved = new MemorySavedMatches()
      saved.saved = savedMatch({ config: start })
      const loadNewSave = saved.load.bind(saved)
      // The old reader sees no match in its slot, even though the new reader can load it.
      const loadSave = spyOn(saved, 'load').mockResolvedValue(null)
      spies.push(loadSave)
      const before = structuredClone(saved.saved)
      const old = load(saved, 'aaaaaaa', 'bbbbbbb')
      await wait()
      expect(old.reloads()).toBe(1)
      expect(loadSave).not.toHaveBeenCalled()
      expect(old.started).toEqual([])
      expect(saved.saved).toEqual(before)
      expect(JSON.parse(values.get('forge:gre:lastMatchConfig')!)).toMatchObject({
        attemptId: 'attempt-saved',
        frontendBuild: 'bbbbbbb',
      })

      loadSave.mockImplementation(loadNewSave)
      const live = load(saved, 'bbbbbbb', 'bbbbbbb')
      await settle(live.session)
      expect(live.reloads()).toBe(0)
      expect(live.started).toEqual(['started', 'resumed'])
      expect(analytics.trackGameResume).toHaveBeenLastCalledWith(
        'resumed',
        expect.objectContaining({ attemptId: start.attemptId, matchId: start.matchId }),
        expect.objectContaining({ via: 'reload' }),
      )
      live.session.clear()
    })

    it('an old page that takes the offer moves the same way, to the match page', async () => {
      tab({})
      const saved = new MemorySavedMatches()
      saved.saved = savedMatch({ config: start, inputs: [new Uint8Array([1, 2])] })
      const before = structuredClone(saved.saved)
      const old = load(saved, 'aaaaaaa', 'bbbbbbb')
      expect(await old.session.resumeSaved(saved.saved, 'offer')).toBe(false)
      expect(old.reloads()).toBe(1)
      expect(old.started).toEqual([])
      expect(old.session.snapshot().browserPhase).toBe('recovering')
      expect(router.reactNavigate).toHaveBeenCalledWith('/match/constructed')
      expect(saved.saved).toEqual(before)
    })

    it('checks the live release even when the page and save agree', async () => {
      tab({})
      const saved = new MemorySavedMatches()
      const original = savedMatch({
        savedBy: analytics.ANALYTICS_RELEASE,
        config: { ...start, frontendBuild: analytics.ANALYTICS_RELEASE },
        inputs: [new Uint8Array([1])],
      })
      saved.saved = original
      const old = load(saved, 'aaaaaaa', 'ccccccc')
      expect(await old.session.resumeSaved(original, 'offer')).toBe(false)
      expect(old.reloads()).toBe(1)
      expect(old.started).toEqual([])
      expect(await saved.load()).toEqual(original)
    })

    it('a match a newer page carried on moves there, whichever release it started on', async () => {
      const values = tab({ ...start, frontendBuild: analytics.ANALYTICS_RELEASE })
      const saved = new MemorySavedMatches()
      const { config: carried } = savedMatch({ config: JSON.parse([...values.values()][0]!) })
      saved.saved = savedMatch({ config: carried, savedBy: 'bbbbbbb' })
      const before = structuredClone(saved.saved)
      const old = load(saved, 'aaaaaaa', 'bbbbbbb')
      await wait()
      expect(old.reloads()).toBe(1)
      expect(old.started).toEqual([])
      expect(saved.saved).toEqual(before)
    })

    it('a page that already reloads for another reason does not resume meanwhile', async () => {
      tab(start)
      const saved = new MemorySavedMatches()
      saved.saved = savedMatch({ config: start })
      const old = load(saved, 'aaaaaaa', 'bbbbbbb')
      expect(old.release.reload()).toBe(true)
      await wait()
      expect(old.reloads()).toBe(1)
      expect(old.started).toEqual([])
      expect(saved.saved).not.toBeNull()
    })

    it('a cancel during the release check counts from the resume', async () => {
      tab({})
      const recovery = spyOn(analytics, 'trackGameRecovery').mockImplementation(() => {})
      spies.push(recovery)
      const saved = new MemorySavedMatches()
      saved.saved = savedMatch({ config: start })
      const page = load(saved, 'aaaaaaa', 'bbbbbbb')
      const from = performance.now()
      const resuming = page.session.resumeSaved(saved.saved, 'offer')
      void page.session.leave()
      expect(await resuming).toBe(false)
      expect(page.reloads()).toBe(0)
      const [outcome, , duration] = recovery.mock.calls.at(-1)!
      expect(outcome).toBe('cancelled')
      expect(duration).toBeLessThanOrEqual(performance.now() - from)
    })

    it('a reload that brings the old page back resumes there, without another', async () => {
      tab(start)
      const saved = new MemorySavedMatches()
      saved.saved = savedMatch({ config: start })
      const first = load(saved, 'aaaaaaa', 'bbbbbbb')
      await wait()
      expect(first.reloads()).toBe(1)
      const second = load(saved, 'aaaaaaa', 'bbbbbbb')
      await settle(second.session)
      expect(second.reloads()).toBe(0)
      expect(second.started).toEqual(['started', 'resumed'])
      second.session.clear()
    })

    it.each([
      ['the live release cannot be read', 'aaaaaaa', null],
      ['the old release is still live', 'aaaaaaa', 'aaaaaaa'],
      ['the page is newer than the match', 'ccccccc', 'ccccccc'],
    ] as const)('resumes in place when %s', async (_name, revision, live) => {
      tab(start)
      const saved = new MemorySavedMatches()
      saved.saved = savedMatch({ config: start })
      const page = load(saved, revision, live)
      await settle(page.session)
      expect(page.reloads()).toBe(0)
      expect(page.started).toEqual(['started', 'resumed'])
      page.session.clear()
    })

    it.each(['bbbbbbb', null])(
      'an unreadable save from another build is not reported lost or failed when live is %s',
      async (live) => {
        const values = tab(start)
        values.set('forge:release:startReloadFrom', 'aaaaaaa')
        const saved = new MemorySavedMatches()
        saved.saved = savedMatch({ config: start })
        const loadSave = spyOn(saved, 'load').mockRejectedValue(new Error('unreadable'))
        const remove = spyOn(saved, 'remove')
        spies.push(loadSave, remove)
        const page = load(saved, 'aaaaaaa', live)
        await settle(page.session)
        expect(page.reloads()).toBe(0)
        expect(page.started).toEqual([])
        expect(page.session.snapshot().browserPhase).toBe('idle')
        expect(values.has('forge:gre:unavailable')).toBe(false)
        expect(localStorage.getItem('forge:gre:lastResumeFailure')).toBeNull()
        expect(remove).not.toHaveBeenCalled()
        expect(saved.saved?.attemptId).toBe(start.attemptId)
      },
    )

    it('the verified live page can report a missing save from an earlier release', async () => {
      const values = tab({ ...start, frontendBuild: 'aaaaaaa' })
      const page = load(new MemorySavedMatches(), 'bbbbbbb', 'bbbbbbb')
      await settle(page.session)
      expect(page.reloads()).toBe(0)
      expect(page.started).toEqual(['failed'])
      expect(values.get('forge:gre:unavailable')).toBe('unavailable')
      expect(analytics.trackGameResume).toHaveBeenLastCalledWith(
        'failed',
        expect.objectContaining({ attemptId: start.attemptId }),
        expect.objectContaining({ reason: 'not-saved' }),
      )
    })

    it('does not reload or look up the match after Back during the release probe', async () => {
      tab(start)
      const saved = new MemorySavedMatches()
      saved.saved = savedMatch({ config: start })
      const loadSave = spyOn(saved, 'load')
      spies.push(loadSave)
      const page = load(saved, 'aaaaaaa', 'bbbbbbb')
      path = '/play/game'
      await settle(page.session)
      expect(page.reloads()).toBe(0)
      expect(loadSave).not.toHaveBeenCalled()
      expect(page.started).toEqual([])
      expect(page.session.snapshot().browserPhase).toBe('idle')
      expect(saved.saved?.attemptId).toBe(start.attemptId)
    })
  })

  it.each([true, false])(
    'a handshake-only save is not offered or counted (replay succeeds: %s)',
    async (works) => {
      const saved = new MemorySavedMatches()
      saved.saved = savedMatch({ inputs: await buildBootstrapMessages(config.matchId, 1) })
      const resume = spyOn(analytics, 'trackGameResume')
      const navigate = spyOn(router, 'reactNavigate').mockImplementation(() => {})
      const replay = spyOn(recovery, 'replayBrowserMatch')
      if (works) {
        replay.mockResolvedValue(replayed())
      } else {
        replay.mockRejectedValue(
          new recovery.BrowserRecoveryError('Changed engine', 'engine-changed'),
        )
      }
      const connect = spyOn(greStore, 'connectSource').mockImplementation(() => {})
      spies.push(resume, navigate, replay, connect)
      const page = new GreSessionStore(null, undefined, { saved })
      expect(await page.resumeOffer()).toBeNull()

      tab(config)
      const reloading = reloaded(saved)
      await settle(reloading)
      expect(replay).toHaveBeenCalledTimes(1)
      expect(connect).toHaveBeenCalledTimes(works ? 1 : 0)
      expect(reloading.snapshot().browserPhase).toBe(works ? 'active' : 'idle')
      expect(resume).not.toHaveBeenCalled()
      expect(localStorage.getItem('forge:gre:lastResumeFailure')).toBeNull()
      reloading.clear()
    },
  )

  it.each<[string, () => SavedMatch | null, string]>([
    ['not-saved', () => null, 'engine-a'],
    ['expired', () => savedMatch({ savedAt: Date.now() - SAVED_MATCH_TTL_MS - 1 }), 'engine-a'],
    ['engine-changed', () => savedMatch(), 'engine-b'],
  ] as const)(
    'a reload that cannot resume (%s) ends on the start screen',
    async (reason, make, build) => {
      const navigate = spyOn(router, 'reactNavigate').mockImplementation(() => {})
      const resume = spyOn(analytics, 'trackGameResume')
      spies.push(navigate, resume)
      const saved = new MemorySavedMatches()
      saved.saved = make()
      const session = reloaded(saved, build)
      await settle(session)

      expect(session.snapshot()).toMatchObject({ browserPhase: 'idle', config: null })
      expect(navigate).toHaveBeenCalledWith('/play/game', true)
      expect(resume).toHaveBeenLastCalledWith(
        'failed',
        expect.objectContaining({ attemptId: 'attempt-saved' }),
        expect.objectContaining({ via: 'reload', reason }),
      )
      if (reason === 'engine-changed') {
        expect(saved.saved).not.toBeNull()
      } else {
        expect(saved.saved).toBeNull()
      }
    },
  )

  it('an engine that fails mid-resume ends the resume on the start screen, not the failed panel', async () => {
    const navigate = spyOn(router, 'reactNavigate').mockImplementation(() => {})
    const resume = spyOn(analytics, 'trackGameResume')
    let onEvent: (event: BrowserEngineEvent) => void = () => {}
    const failure = new BrowserEngineFailure('The local engine stopped unexpectedly.', {
      category: 'runtime',
      operation: 'match',
      kind: 'engine-error',
      lastStage: 'match-started',
    })
    // The worker dies during the replay: its error event arrives, then the replay rejects.
    const replay = spyOn(recovery, 'replayBrowserMatch').mockImplementation(() => {
      onEvent({ event: 'error', data: failure, at: 0 })
      return Promise.reject(failure)
    })
    spies.push(navigate, resume, replay)
    const saved = new MemorySavedMatches()
    saved.saved = savedMatch()
    const before = await saved.load()
    const engine = {
      releaseId: 'engine-a',
      createMatch: () => Promise.resolve({ matchId: config.matchId, source: {} }),
      dispose: () => {},
      diagnostics: () => ({ failed: true, disposed: false }),
      failureCause: () => null,
      fetchCardMeta: () => Promise.resolve(new Map()),
    } as unknown as BrowserEngine
    const session = new GreSessionStore(
      undefined,
      (listener) => {
        onEvent = listener
        return engine
      },
      {
        store: greStore,
        reportFailure,
        markers: new LiveMatchMarkers(fakeOrigin().page().marker),
        saved,
      },
    )
    await settle(session)

    expect(session.snapshot()).toMatchObject({ browserPhase: 'idle', config: null })
    expect(navigate).toHaveBeenCalledWith('/play/game', true)
    expect(resume).toHaveBeenLastCalledWith(
      'failed',
      expect.objectContaining({ attemptId: 'attempt-saved' }),
      expect.objectContaining({ via: 'reload' }),
    )
    // The crash is reported once, as every engine failure is.
    expect(reportFailure).toHaveBeenCalledTimes(1)
    expect(reportFailure.mock.calls[0]![0]).toBe(failure)
    expect(await saved.load()).toEqual(before)
  })

  it.each([
    ['commander', true, 'asset'],
    ['constructed', false, 'manifest'],
    ['draft', true, 'manifest'],
    ['sealed', true, 'manifest'],
    ['constructed', true, 'manifest'],
    ['puzzle', true, 'manifest'],
  ] as const)(
    'keeps a %s save after startup fails (trial %s, %s)',
    async (gameType, trial, stage) => {
      const navigate = spyOn(router, 'reactNavigate').mockImplementation(() => {})
      spies.push(navigate)
      tab({})
      const engineBuild = 'a'.repeat(64)
      const start = {
        ...config,
        engineBuild,
        gameType,
        ...((gameType === 'constructed' && trial) || gameType === 'sealed'
          ? { courseEvent: 'course', courseGame: 1, returnPath: '/play/limited' }
          : {}),
        ...(gameType === 'puzzle' ? { challengeId: 'puzzle-1', puzzleText: '[x]' } : {}),
      }
      const original = savedMatch({ config: start })
      const saved = new MemorySavedMatches()
      saved.saved = original
      const session = new GreSessionStore(
        null,
        () =>
          ({
            releaseId: engineBuild,
            createMatch: async () => {
              throw new Error(`${stage} failed`)
            },
            dispose() {},
          }) as unknown as BrowserEngine,
        {
          store: greStore,
          reportFailure,
          saved,
          crossBuildResume: trial,
          releases: releasesWith(async () => engineBuild),
        },
      )
      expect(await session.resumeSaved(original, 'offer')).toBe(false)
      expect(await saved.load()).toEqual(original)
      expect(await session.resumeOffer()).toMatchObject({ status: 'retry' })
      expect(session.snapshot()).toMatchObject({ config: null, browserPhase: 'idle' })
      if (gameType === 'puzzle') {
        expect(navigate).toHaveBeenLastCalledWith('/play/game', true)
      } else if (gameType === 'sealed') {
        expect(navigate).toHaveBeenLastCalledWith('/play/limited?mode=sealed', true)
      } else if (start.returnPath) {
        expect(navigate).toHaveBeenLastCalledWith(start.returnPath, true)
      }
    },
  )

  it.each(['constructed', 'draft', 'sealed', 'puzzle'] as const)(
    'keeps a %s save from an incompatible engine outside the trial',
    async (gameType) => {
      const navigate = spyOn(router, 'reactNavigate').mockImplementation(() => {})
      const connect = spyOn(greStore, 'connectSource')
      spies.push(navigate, connect)
      tab({})
      const saved = new MemorySavedMatches()
      const original = savedMatch({
        config: {
          ...config,
          gameType,
          ...(gameType === 'puzzle' ? { challengeId: 'puzzle-1', puzzleText: '[x]' } : {}),
        },
      })
      saved.saved = original
      const session = reloaded(saved, 'another-engine')
      expect(await session.resumeSaved(original, 'offer')).toBe(false)
      expect(await saved.load()).toEqual(original)
      expect(await session.resumeOffer()).toMatchObject({ status: 'incompatible' })
      expect(connect).not.toHaveBeenCalled()
    },
  )

  it('offers the same save after a passing storage read error on reload', async () => {
    const navigate = spyOn(router, 'reactNavigate').mockImplementation(() => {})
    spies.push(navigate)
    tab(config)
    const saved = new MemorySavedMatches()
    const original = savedMatch()
    saved.saved = original
    spies.push(spyOn(saved, 'load').mockRejectedValueOnce(new DOMException('busy', 'UnknownError')))
    const session = reloaded(saved)
    await settle(session)
    expect(await saved.load()).toEqual(original)
    expect(await session.resumeOffer()).toMatchObject({
      status: 'retry',
      saved: { attemptId: original.attemptId },
    })
  })

  it('only offers to recheck failed storage after a known save could not load', async () => {
    tab({})
    const saved = new MemorySavedMatches()
    const load = spyOn(saved, 'load').mockRejectedValue(new DOMException('busy', 'UnknownError'))
    spies.push(
      load,
      spyOn(router, 'reactNavigate').mockImplementation(() => {}),
    )
    expect(await reloaded(saved).resumeOffer()).toBeNull()
    tab(config)
    const reloading = reloaded(saved)
    await settle(reloading)
    expect(await reloading.resumeOffer()).toMatchObject({ status: 'storage-unavailable' })
  })

  it('never offers a completed game even if storage could not delete it at completion', async () => {
    tab({})
    const saved = new MemorySavedMatches()
    const original = savedMatch()
    saved.saved = original
    greStore = offlineGreStore({ savedMatches: saved })
    greStore.saver.sourceAttached(config, undefined, {
      meta: original,
      inputCount: 0,
      messages: [],
      frames: new FrameChain(),
    })
    spies.push(
      spyOn(saved, 'remove').mockRejectedValueOnce(new DOMException('busy', 'UnknownError')),
    )
    greStore.saver.sessionFinished('completed')
    await greStore.saver.settled()
    expect(await saved.load()).toEqual(original)

    const next = reloaded(saved)
    expect(await next.resumeOffer()).toBeNull()
    expect(await saved.load()).toBeNull()
  })

  it('opens a resumed challenge under a history entry that cannot auto-start', async () => {
    tab({})
    const navigate = spyOn(router, 'reactNavigate').mockImplementation(() => {})
    spies.push(navigate)
    const saved = new MemorySavedMatches()
    const original = savedMatch({
      config: { ...config, gameType: 'puzzle', challengeId: 'puzzle-1', puzzleText: '[x]' },
    })
    saved.saved = original
    const session = reloaded(saved, 'another-engine')
    expect(await session.resumeSaved(original, 'offer')).toBe(false)
    expect(navigate).toHaveBeenNthCalledWith(1, '/challenge/puzzle-1', false, {
      resumePuzzle: true,
    })
    expect(navigate).toHaveBeenLastCalledWith('/play/game', true)
    expect(await saved.load()).toEqual(original)
  })

  it.each(['cancel', 'timeout'] as const)(
    'keeps the last live save on rebuild %s',
    async (stop) => {
      const navigate = spyOn(router, 'reactNavigate').mockImplementation(() => {})
      spies.push(navigate)
      tab({})
      const saved = new MemorySavedMatches()
      const original = savedMatch({ crashRetried: true })
      saved.saved = original
      greStore = offlineGreStore({ savedMatches: saved })
      greStore.saver.sourceAttached(config, undefined, {
        meta: original,
        inputCount: 0,
        messages: [],
        frames: new FrameChain(),
      })
      const closed = new AbortController()
      const engine = {
        createMatch: () =>
          new Promise((_resolve, reject) =>
            closed.signal.addEventListener('abort', () => reject(closed.signal.reason), {
              once: true,
            }),
          ),
        dispose: () => closed.abort(new Error('disposed')),
        diagnostics: () => ({ failed: true, disposed: closed.signal.aborted }),
      } as unknown as BrowserEngine
      const session = new GreSessionStore(config, () => engine, {
        store: greStore,
        saved,
        reportFailure,
      })
      const live = session as unknown as {
        browserPhase: string
        browserRecoveryController: AbortController
        failBrowser(error: string): Promise<void>
      }
      live.browserPhase = 'active'
      spies.push(
        spyOn(greStore, 'browserReplaySnapshot').mockReturnValue(
          new BrowserReplayCollector(config).snapshot('failure'),
        ),
      )
      await live.failBrowser('stopped')
      const rebuilding = session.recoverBrowser()
      if (stop === 'cancel') {
        await session.leave()
      } else {
        live.browserRecoveryController.abort(new Error('Recovery took too long.'))
      }
      expect(await rebuilding).toBe(false)
      await greStore.saver.settled()
      expect(await saved.load()).toEqual(original)
      if (stop === 'timeout') {
        expect(session.snapshot().browserPhase).toBe('failed')
        await session.leave()
      }
      expect(await session.resumeOffer()).toMatchObject({
        saved: { attemptId: original.attemptId },
      })
    },
  )

  it.each(['finish', 'stall', 'cancel', 'cross-build', 'cross-build stall'] as const)(
    'measures the replay timeout from the last completed move: %s',
    async (outcome) => {
      tab({})
      const saved = new MemorySavedMatches()
      const original = await trialSave()
      saved.saved = original
      const cross = outcome.startsWith('cross-build')
      const limit = cross ? 60_000 : 240_000
      const session = reloaded(saved, cross ? destinationEngine : sourceEngine, undefined, cross)
      const resume = spyOn(analytics, 'trackGameResume')
      const connect = spyOn(greStore, 'connectSource').mockImplementation(() => {})
      const clock = recoveryClock()
      spies.push(
        resume,
        connect,
        { mockRestore: clock.restore },
        spyOn(LiveMatchMarkers.prototype, 'runningElsewhere').mockResolvedValue(false),
        spyOn(router, 'reactNavigate').mockImplementation(() => {}),
        spyOn(recovery, 'replayBrowserMatch').mockImplementation(
          async (_, _match, _config, _plan, signal, progress) => {
            clock.advance(limit - 1)
            progress!(1, 2)
            clock.advance(limit - 1)
            expect(signal.aborted).toBe(false)
            if (outcome === 'cancel') {
              await session.leave()
            } else if (outcome.endsWith('stall')) {
              clock.advance(1)
            } else {
              progress!(2, 2)
            }
            signal.throwIfAborted()
            return replayed()
          },
        ),
      )
      const finished = outcome === 'finish' || outcome === 'cross-build'
      expect(await session.resumeSaved(original, 'offer')).toBe(finished)
      expect(connect).toHaveBeenCalledTimes(finished ? 1 : 0)
      if (!finished) {
        expect(saved.saved).toEqual(original)
      }
      if (outcome === 'cancel') {
        expect(session.snapshot().browserPhase).toBe('idle')
        expect(resume.mock.calls.map(([event]) => event)).toEqual(['started'])
      } else {
        expect(resume).toHaveBeenLastCalledWith(
          finished ? 'resumed' : 'failed',
          expect.anything(),
          expect.objectContaining({
            durationMs: finished ? 2 * (limit - 1) : 2 * limit - 1,
            inputsDone: finished ? 2 : 1,
            inputsTotal: 2,
            sinceMoveMs: finished ? 0 : limit,
            hidden: false,
            ...(cross ? { crossBuild: true } : {}),
            ...(finished ? {} : { reason: 'replay-timeout' }),
          }),
        )
      }
      session.clear()
    },
  )

  it('resumes a Commander pod with all its decks and the saved AI cuts', async () => {
    const replay = spyOn(recovery, 'replayBrowserMatch').mockResolvedValue(replayed())
    const connect = spyOn(greStore, 'connectSource').mockImplementation(() => {})
    spies.push(replay, connect)
    const launches: unknown[][] = []
    const engine = {
      releaseId: 'engine-a',
      createMatch: (...args: unknown[]) => {
        launches.push(args)
        return Promise.resolve({ matchId: config.matchId, source: openSource() })
      },
      dispose: () => {},
      diagnostics: () => ({ failed: false, disposed: false }),
      fetchCardMeta: () => Promise.resolve(new Map()),
    } as unknown as BrowserEngine
    const saved = new MemorySavedMatches()
    saved.saved = savedMatch({
      aiCuts: [4, 9],
      config: { ...config, gameType: 'commander', additionalAiDecks: ['deck C', 'deck D'] },
    })
    const session = new GreSessionStore(undefined, () => engine, {
      store: greStore,
      reportFailure,
      markers: new LiveMatchMarkers(fakeOrigin().page().marker),
      saved,
    })
    await settle(session)

    expect(launches).toHaveLength(1)
    expect(launches[0]!.slice(6)).toEqual([
      [4, 9],
      ['deck C', 'deck D'],
    ])
    session.clear()
  })

  it('a reload away from the match page leaves the saved match for the offer', async () => {
    path = '/play/game'
    const saved = new MemorySavedMatches()
    saved.saved = savedMatch()
    const session = reloaded(saved)
    expect(session.snapshot()).toMatchObject({ browserPhase: 'idle', config: null })
    expect((await session.resumeOffer())?.saved?.attemptId).toBe('attempt-saved')
  })

  it('replaces the save of a game still playing in another tab without stopping that game', async () => {
    path = '/play/game'
    spies.push(spyOn(router, 'reactNavigate').mockImplementation(() => {}))
    const origin = fakeOrigin()
    const saved = new MemorySavedMatches()
    function openTab() {
      const store = offlineGreStore({ savedMatches: saved })
      const send = mock(() => {})
      let sink: GreFrameSink | undefined
      const source: GreFrameSource = {
        isOpen: true,
        canSend: true,
        start: (next) => {
          sink = next
        },
        stop() {},
        send,
      }
      const session = new GreSessionStore(
        null,
        () =>
          ({
            releaseId: 'engine-a',
            createMatch: async (
              ...[, , , , matchId]: Parameters<BrowserEngine['createMatch']>
            ) => ({
              matchId,
              source,
            }),
            diagnostics: () => ({ failed: false, disposed: false }),
            dispose() {},
            fetchCardMeta: async () => new Map(),
          }) as unknown as BrowserEngine,
        {
          store,
          reportFailure,
          markers: new LiveMatchMarkers(origin.page().marker),
          saved,
          release: { reloadBeforeStart: () => false, reload: () => true },
        },
      )
      return {
        session,
        store,
        send,
        receive: (...messages: GreFrameBatch['messages']) =>
          sink!.onBatch({ messages, byteLength: 0 }),
      }
    }
    const first = openTab()
    const second = openTab()
    try {
      const decks = {
        gameType: 'constructed' as const,
        seat1Deck: '60 Forest',
        seat2Deck: '60 Plains',
      }
      first.session.startBrowser(decks, false)
      const firstMatch = await first.session.connectBrowser(first.session.config!)
      await first.store.saver.settled()
      expect(await saved.load()).toMatchObject({ config: { matchId: firstMatch } })
      expect(await second.session.resumeOffer()).toBeNull()

      second.session.startBrowser(decks, false)
      const secondMatch = await second.session.connectBrowser(second.session.config!)
      await second.store.saver.settled()
      const replacement = await saved.load()
      expect(replacement).toMatchObject({ config: { matchId: secondMatch } })
      expect(secondMatch).not.toBe(firstMatch)

      first.receive(fullGameState(1, {}), availableActions(1, 1, [{ actionType: ActionType.Pass }]))
      const sent = first.send.mock.calls.length
      await first.store.passPriority()
      expect(first.send).toHaveBeenCalledTimes(sent + 1)
      first.receive(fullGameState(2, { turnInfo: { turnNumber: 2 } }))
      expect(first.store.gameStateId).toBe(2)
      expect(first.session.snapshot().browserPhase).toBe('active')
      await first.store.saver.settled()
      expect(await saved.load()).toEqual(replacement)
      await first.session.leave()
      await first.store.saver.settled()
      expect(await saved.load()).toEqual(replacement)
    } finally {
      first.session.clear()
      second.session.clear()
    }
  })

  it.each([
    ['', false],
    [', and says that the save lacks moves', true],
  ])('a rebuild disposes the engine it replaces%s', async (_name, short) => {
    path = '/play/game'
    const navigate = spyOn(router, 'reactNavigate').mockImplementation(() => {})
    const replay = spyOn(recovery, 'replayBrowserMatch').mockResolvedValue(replayed())
    const connect = spyOn(greStore, 'connectSource').mockImplementation(() => {})
    spies.push(navigate, replay, connect)
    const engines: { disposed: boolean }[] = []
    const engine = () => {
      const made = {
        disposed: false,
        releaseId: 'engine-a',
        createMatch: () => Promise.resolve({ matchId: config.matchId, source: openSource() }),
        dispose: () => {
          made.disposed = true
        },
        diagnostics: () => ({ failed: false, disposed: false }),
        fetchCardMeta: () => Promise.resolve(new Map()),
      }
      engines.push(made)
      return made as unknown as BrowserEngine
    }
    const saved = new MemorySavedMatches()
    saved.saved = savedMatch()
    const session = new GreSessionStore(undefined, engine, {
      store: greStore,
      reportFailure,
      markers: new LiveMatchMarkers(fakeOrigin().page().marker),
      saved,
    })
    // An engine a deck check left on the page.
    const idle = engine()
    ;(session as unknown as { browserEngine: unknown }).browserEngine = idle

    const statsId = analytics.statsId(saved.saved!.config)!
    if (short) {
      // As after a whole-browser kill: only the save itself still says it.
      await saved.markShort(saved.saved!.attemptId)
    }
    expect(await session.resumeSaved(saved.saved, 'offer')).toBe(true)
    expect(session.snapshot().browserSteppedBack).toBe(short)
    localStore.removeItem('forge:gre:saveShort')
    expect(session.config?.attemptId).not.toBe(config.attemptId)
    expect(analytics.statsId(session.config!)).toBe(statsId)
    expect(engines).toHaveLength(2)
    expect(engines[0]!.disposed).toBe(true)
    expect(engines[1]!.disposed).toBe(false)
    session.clear()
  })

  it.each([
    ['resumes from the copy of the engine', '', ['restore'], { engineCopy: 'used' }],
    [
      'replays in another engine when the copy does not load',
      'restore',
      ['restore', 'create'],
      { engineCopy: 'load-failed' },
    ],
    [
      'replays in another engine when the copy leads elsewhere',
      'replay',
      ['restore', 'create'],
      { engineCopy: 'replay-failed', copyReason: 'state-differs' },
    ],
    [
      'leaves the copy alone after a resume that failed',
      'before',
      ['create'],
      { engineCopy: 'after-failure' },
    ],
    [
      'replays in another engine when the copy takes too long',
      'late',
      ['restore', 'create'],
      { engineCopy: 'timeout' },
    ],
    ['says when the save has no copy', 'absent', ['create'], { engineCopy: 'absent' }],
    ['leaves the copy alone once copies are off', 'off', ['create'], {}],
    [
      'replays when the copy is of another engine',
      'other-engine',
      ['create'],
      { engineCopy: 'other-engine' },
    ],
    [
      'stops when a replayed move kills every engine',
      'always',
      ['restore', 'create'],
      { engineCopy: 'replay-failed', copyReason: 'replay-threw', outcome: 'failed' },
    ],
  ])('%s', async (_name, fails, calls, told) => {
    path = '/play/game'
    const navigate = spyOn(router, 'reactNavigate').mockImplementation(() => {})
    const replay = spyOn(recovery, 'replayBrowserMatch').mockResolvedValue(replayed())
    const connect = spyOn(greStore, 'connectSource').mockImplementation(() => {})
    const resume = spyOn(analytics, 'trackGameResume').mockImplementation(() => {})
    spies.push(navigate, replay, connect, resume)
    if (fails === 'replay') {
      replay.mockRejectedValueOnce(
        new recovery.BrowserRecoveryError('Another board.', 'state-differs'),
      )
    }
    if (fails === 'always') {
      replay.mockRejectedValue(new Error('The engine died'))
    }
    const late = new AbortController()
    if (fails === 'late') {
      spies.push(spyOn(AbortSignal, 'timeout').mockReturnValue(late.signal))
    }
    const seen: string[] = []
    const engines: { disposed: boolean; images: boolean }[] = []
    const engine = (_events: unknown, _release: unknown, plain = false) => {
      const started = async (how: string) => {
        seen.push(how)
        if (how === fails) {
          throw new Error('The engine image does not fit')
        }
        if (how === 'restore' && fails === 'late') {
          late.abort()
          await new Promise(() => {})
        }
        return { matchId: config.matchId, source: openSource() }
      }
      const made = {
        disposed: false,
        images: !plain,
        releaseId: 'engine-a',
        createMatch: () => started('create'),
        restoreMatch: () => started('restore'),
        dispose: () => {
          made.disposed = true
        },
        diagnostics: () => ({ failed: false, disposed: false }),
        fetchCardMeta: () => Promise.resolve(new Map()),
      }
      engines.push(made)
      return made as unknown as BrowserEngine
    }
    const saved = new MemorySavedMatches()
    const original = savedMatch()
    saved.saved = original
    if (fails !== 'absent') {
      saved.copy = await packCopy({
        engineBuild: fails === 'other-engine' ? 'engine-b' : 'engine-a',
        image: new Uint8Array([1]),
        tape: [{ sent: original.inputs[0]! }],
        random: 0,
      })
    }
    if (fails === 'before') {
      new MatchReopenings({}).start(config.matchId, original.attemptId, 'reload')('failed')
    }
    let asked = 0
    const session = new GreSessionStore(undefined, engine, {
      store: greStore,
      reportFailure,
      markers: new LiveMatchMarkers(fakeOrigin().page().marker),
      saved,
      copies: () => {
        asked++
        return fails !== 'off'
      },
    })
    expect(await session.resumeSaved(original, 'offer')).toBe(fails !== 'always')
    expect(asked).toBe(1)
    expect(seen).toEqual(calls)
    const [outcome, , detail] = resume.mock.lastCall!
    const { engineCopy, copyReason } = detail!
    expect<Record<string, unknown>>({ outcome, engineCopy, copyReason }).toEqual({
      engineCopy: undefined,
      copyReason: undefined,
      outcome: 'resumed',
      ...told,
    })
    expect(replay.mock.lastCall?.[3].copy == null).toBe(calls.at(-1) === 'create')
    // The rest of a match whose copy failed plays on an engine that cannot be copied.
    expect(engines.map(({ images }) => images)).toEqual(
      ['before', 'off'].includes(fails) ? [false] : calls.map((_, index) => index === 0),
    )
    expect(copiesOver(analytics.statsId(config))).toBe(calls.length > 1)
    localStore.removeItem('forge:gre:copying')
    expect(engines.map(({ disposed }) => disposed)).toEqual(
      calls.map((_, index) => index < calls.length - 1 || fails === 'always'),
    )
    session.clear()
  })

  const sourceEngine = 'a'.repeat(64)
  const destinationEngine = 'b'.repeat(64)

  async function trialSave() {
    const request = { type: GREMessageType.ActionsAvailableReq, gameStateId: 9, msgId: 11 }
    const bootstrap = await buildBootstrapMessages(config.matchId, 1)
    return savedMatch({
      config: { ...config, engineBuild: sourceEngine },
      aiCuts: [],
      checkpoint: {
        inputCount: bootstrap.length,
        request,
        stateId: 9,
        fingerprint: '{}',
        random: 40,
      },
      inputs: [...bootstrap, await buildGreWrapper({ type: 15, gameStateId: 9, respId: 11 })],
    })
  }

  it.each(['removed', 'replaced'] as const)(
    'does not publish a replay after another page has %s the source save',
    async (conflict) => {
      tab({})
      const saved = new MemorySavedMatches()
      const original = await trialSave()
      saved.saved = original
      greStore = offlineGreStore({ savedMatches: saved })
      const resume = spyOn(analytics, 'trackGameResume')
      const connect = spyOn(greStore, 'connectSource').mockImplementation(() => {})
      const navigate = spyOn(router, 'reactNavigate').mockImplementation(() => {})
      const newer = savedMatch({
        attemptId: 'new-owner',
        config: { ...config, attemptId: 'new-owner' },
      })
      const replay = spyOn(recovery, 'replayBrowserMatch').mockImplementation(async () => {
        const collector = new BrowserReplayCollector(config)
        if (conflict === 'removed') {
          await saved.remove(original.attemptId)
        } else {
          await saved.begin(newer, newer.inputs)
        }
        return {
          collector,
          history: [],
          batches: [],
          frames: new FrameChain(),
          request: null,
          checkpoint: null,
        }
      })
      spies.push(resume, connect, navigate, replay)
      const dispose = mock(() => {})
      const engine = {
        releaseId: destinationEngine,
        createMatch: async () => ({
          matchId: config.matchId,
          source: { isOpen: true, interrupted: new AbortController().signal },
        }),
        dispose,
      } as unknown as BrowserEngine
      const session = new GreSessionStore(null, () => engine, {
        store: greStore,
        reportFailure,
        markers: new LiveMatchMarkers(fakeOrigin().page().marker),
        saved,
        crossBuildResume: true,
        releases: releasesWith(async () => destinationEngine),
      })
      expect(await session.resumeSaved(original, 'offer')).toBe(false)
      expect(session.snapshot().browserPhase).toBe('idle')
      expect(connect).not.toHaveBeenCalled()
      expect(dispose).toHaveBeenCalledTimes(1)
      expect(resume.mock.calls.map(([outcome]) => outcome)).toEqual(['started', 'failed'])
      expect(resume).toHaveBeenLastCalledWith(
        'failed',
        expect.anything(),
        expect.objectContaining({ reason: 'cross-build-save-changed' }),
      )
      if (conflict === 'removed') {
        expect(saved.saved).toBeNull()
      } else {
        expect(saved.saved).toEqual(newer)
      }
    },
  )

  it('does not publish a verified same-engine replay when the replacement cannot be saved', async () => {
    tab({})
    const saved = new MemorySavedMatches()
    const original = savedMatch()
    saved.saved = original
    spies.push(
      spyOn(router, 'reactNavigate').mockImplementation(() => {}),
      spyOn(recovery, 'replayBrowserMatch').mockResolvedValue(replayed()),
      spyOn(saved, 'promote').mockRejectedValueOnce(new DOMException('full', 'QuotaExceededError')),
    )
    const connect = spyOn(greStore, 'connectSource').mockImplementation(() => {})
    spies.push(connect)
    const session = reloaded(saved)

    expect(await session.resumeSaved(original, 'offer')).toBe(false)
    expect(connect).not.toHaveBeenCalled()
    expect(await saved.load()).toEqual(original)
    expect(await session.resumeOffer()).toMatchObject({ status: 'retry' })
    expect(await session.resumeSaved(original, 'offer')).toBe(true)
    expect(await saved.load()).toMatchObject({ config: { matchId: original.config.matchId } })
    expect(connect).toHaveBeenCalledTimes(1)
    session.clear()
  })

  describe('a save of an engine that a later release replaced', () => {
    const own = 'a'.repeat(64)
    const today = 'b'.repeat(64)

    /** A page whose site has `files` and whose engines start unless `foreign` names them. */
    async function page({
      files = [own],
      foreign = [] as string[],
      offline = false,
      saved = new MemorySavedMatches(),
      original = savedMatch({ config: { ...config, engineBuild: own } }),
      crossBuildResume = false,
    } = {}) {
      tab({})
      saved.saved ??= original
      greStore = offlineGreStore({ savedMatches: saved })
      const resume = spyOn(analytics, 'trackGameResume')
      const replay = spyOn(recovery, 'replayBrowserMatch').mockImplementation(
        async (engine, _match, _config, plan) => {
          ran.push(engine.releaseId)
          plans.push(plan)
          return replayed()
        },
      )
      spies.push(
        spyOn(router, 'reactNavigate').mockImplementation(() => {}),
        spyOn(greStore, 'connectSource').mockImplementation(() => {}),
        resume,
        replay,
      )
      const ran: string[] = []
      const plans: recovery.ReplayPlan[] = []
      const engines: { releaseId: string; failed: boolean; dispose: ReturnType<typeof mock> }[] = []
      const releases = new GameReleases(
        async () => ({ releaseId: today }),
        async (releaseId) => {
          if (offline) {
            throw new Error('offline')
          }
          return files.includes(releaseId) ? ({ releaseId } as unknown as BrowserRelease) : null
        },
      )
      const factory = (
        onEvent: (event: BrowserEngineEvent) => void,
        release?: () => Promise<BrowserRelease>,
      ) => {
        const engine = { releaseId: '', failed: false, dispose: mock(() => {}) }
        const ready = async () => {
          engine.releaseId = (await (release?.() ?? releases.releaseFor(undefined))).releaseId
          if (foreign.includes(engine.releaseId)) {
            throw new BrowserEngineFailure(STALE_PAGE_REFUSAL, {
              category: 'runtime',
              operation: 'initialize',
              kind: 'stale-page',
              lastStage: 'worker-created',
            })
          }
          onEvent({
            event: 'release-ready',
            data: { releaseId: engine.releaseId },
          } as unknown as BrowserEngineEvent)
          return 'catalog'
        }
        engines.push(engine)
        return Object.assign(engine, {
          catalogVersion: ready,
          checkDecklist: async () => {
            await ready()
            return { mainboard: [], sideboard: [], commandZone: [], errors: [] }
          },
          createMatch: async (
            ...[, , , , matchId = config.matchId]: Parameters<BrowserEngine['createMatch']>
          ) => {
            await ready()
            return { matchId, source: openSource() }
          },
          diagnostics: () => ({ failed: engine.failed, disposed: false }),
          failureCause: () => null,
          fetchCardMeta: async () => new Map(),
        }) as unknown as BrowserEngine
      }
      const session = new GreSessionStore(null, factory, {
        store: greStore,
        reportFailure,
        markers: new LiveMatchMarkers(fakeOrigin().page().marker),
        saved,
        crossBuildResume,
        releases,
        release: { reloadBeforeStart: () => false, reload: () => true },
      })
      return { session, saved, original, resume, ran, plans, engines }
    }
    const nextGame = { ...config, attemptId: 'next', matchId: 'next-match', engineBuild: undefined }

    it('is offered for four days', async () => {
      const day = 24 * 60 * 60 * 1000
      const aged = (days: number) =>
        savedMatch({
          savedAt: Date.now() - days * day,
          config: { ...config, engineBuild: own },
        })
      const kept = await page({ original: aged(3.9) })
      expect(await kept.session.resumeOffer()).toMatchObject({ status: 'ready' })
      const late = await page({ original: aged(4.1) })
      expect(await late.session.resumeOffer()).toBeNull()
    })

    it.each(['offer', 'reload'] as const)('runs on that engine (%s)', async (via) => {
      const { session, original, ran, resume, saved } = await page()
      expect(await session.resumeSaved(original, via)).toBe(true)
      expect(ran).toEqual([own])
      expect(resume).toHaveBeenLastCalledWith(
        'resumed',
        expect.anything(),
        expect.objectContaining({ replayEngine: 'earlier' }),
      )
      // Reopened once more, it is still that engine's game.
      expect((await saved.load())?.config.engineBuild).toBe(own)
      session.clear()
    })

    it.each([
      ['on its own engine gets the ordinary replay and its time', [own], undefined],
      ['without that engine gets one bounded try on the new one', [], today],
    ] as const)('a game %s', async (_what, files, crossBuildTo) => {
      const trial = await trialSave()
      const original = { ...trial, config: { ...trial.config, engineBuild: own } }
      const { session, ran, plans, resume } = await page({
        files: [...files],
        original,
        crossBuildResume: true,
      })
      const limits: number[] = []
      const timer = globalThis.setTimeout
      spies.push(
        spyOn(globalThis, 'setTimeout').mockImplementation(((run: () => void, delay = 0) => {
          limits.push(delay)
          return timer(run, delay)
        }) as unknown as typeof setTimeout),
      )
      expect(await session.resumeSaved(original, 'offer')).toBe(true)
      expect(ran).toEqual([crossBuildTo ?? own])
      expect(plans[0]!.crossBuildTo).toBe(crossBuildTo)
      expect(limits.some((delay) => delay > 50_000 && delay <= 60_000)).toBe(!!crossBuildTo)
      expect('crossBuild' in resume.mock.lastCall![2]!).toBe(!!crossBuildTo)
      session.clear()
    })

    it.each([
      ['starting another game', (session: GreSessionStore) => session.startBrowser(nextGame)],
      ['Play again', (session: GreSessionStore) => session.playAgain()],
      ['leaving', (session: GreSessionStore) => session.leave()],
    ] as const)('leaves that engine behind on %s', async (_how, end) => {
      const { session, original, engines } = await page()
      await session.resumeSaved(original, 'offer')
      await end(session)
      expect(engines[0]!.dispose).toHaveBeenCalled()
      session.startBrowser(nextGame)
      await session.connectBrowser(session.config!)
      expect(engines.map(({ releaseId }) => releaseId)).toEqual([own, today])
      expect(session.config?.engineBuild).toBe(today)
      session.clear()
    })

    it.each([
      ["today's engine names", today],
      ['an earlier engine leaves out', undefined],
    ] as const)('Play again after a game on %s the engine in its report', async (_which, build) => {
      const { session, original } = await page()
      const lifecycle = spyOn(analytics, 'trackBrowserLifecycle')
      spies.push(lifecycle)
      if (build) {
        session.startBrowser(nextGame)
        await session.connectBrowser(session.config!)
      } else {
        await session.resumeSaved(original, 'offer')
      }
      await session.playAgain()
      const [event, context] = lifecycle.mock.lastCall!
      expect([event, context.engineBuild]).toEqual(['retry', build])
      session.clear()
    })

    it("checks decks on today's engine and keeps the game's own", async () => {
      const { session, original, engines } = await page()
      await session.resumeSaved(original, 'offer')
      await session.checkDecklist('60 Forest', 'constructed', false)
      await session.checkDecklist('60 Mountain', 'constructed', false)
      expect(engines.map(({ releaseId }) => releaseId)).toEqual([own, today])
      expect(engines[0]!.dispose).not.toHaveBeenCalled()
      session.startBrowser(nextGame)
      expect(engines[1]!.dispose).toHaveBeenCalled()
      session.clear()
    })

    it('runs on that engine again when Recover game rebuilds it', async () => {
      const { session, original, ran, engines } = await page()
      await session.resumeSaved(original, 'offer')
      const journal = new BrowserReplayCollector(session.config!)
      for (const bytes of await buildBootstrapMessages('m', 1)) {
        journal.outgoing(bytes)
      }
      spies.push(
        spyOn(greStore, 'browserReplaySnapshot').mockReturnValue(journal.snapshot('failure')),
      )
      engines[0]!.failed = true
      await (session as unknown as { failBrowser(error: Error): Promise<void> }).failBrowser(
        new Error('Playback projection terminated'),
      )
      // The stopped panel warms the engine that Recover game takes.
      expect(engines).toHaveLength(2)
      // The game goes on under another match id, and still gets no copies.
      const stopped = session.config!.matchId!
      const game = analytics.statsId(session.config!)!
      endCopies(game, 'not-kept')
      expect(await session.recoverBrowser()).toBe(true)
      expect(session.config!.matchId).not.toBe(stopped)
      expect(analytics.statsId(session.config!)).toBe(game)
      expect(copiesOver(game)).toBe(true)
      localStore.removeItem('forge:gre:copying')
      expect(ran).toEqual([own, own])
      expect(engines).toHaveLength(2)
      await session.playAgain()
      expect(engines.at(-1)!.dispose).toHaveBeenCalled()
      session.clear()
    })

    it.each([
      ['files-gone', { files: [] }],
      ['protocol-differs', { foreign: [own] }],
    ] as const)("goes to today's engine when it cannot start: %s", async (ownEngine, site) => {
      const { session, original, ran, engines, resume } = await page({
        ...site,
        files: 'files' in site ? [...site.files] : [own],
        foreign: 'foreign' in site ? [...site.foreign] : [],
      })
      expect(await session.resumeSaved(original, 'offer')).toBe(true)
      expect(ran).toEqual([today])
      expect(engines.at(-1)!.dispose).not.toHaveBeenCalled()
      expect(resume).toHaveBeenLastCalledWith(
        'resumed',
        expect.anything(),
        expect.objectContaining({ replayEngine: 'new', ownEngine }),
      )
      session.clear()
    })

    it.each([
      ['the same page', 'incompatible'],
      ['a newer page', 'ready'],
    ] as const)(
      'after its engine refused the page and the new one its board, %s finds it %s',
      async (_page, status) => {
        const first = await page({ foreign: [own] })
        spies.push(
          spyOn(recovery, 'replayBrowserMatch').mockRejectedValue(
            new recovery.BrowserRecoveryError('Different board', 'state-differs'),
          ),
        )
        expect(await first.session.resumeSaved(first.original, 'offer')).toBe(false)
        const failure = JSON.parse(localStorage.getItem('forge:gre:lastResumeFailure')!) as object
        if (status === 'ready') {
          localStorage.setItem(
            'forge:gre:lastResumeFailure',
            JSON.stringify({ ...failure, page: 'another' }),
          )
        }
        // A page load forgets which engines refused it.
        const again = new GreSessionStore(null, undefined, {
          store: greStore,
          saved: first.saved,
          reportFailure,
          releases: releasesWith(async () => today, [own]),
        })
        expect(await again.resumeOffer()).toMatchObject({ status })
      },
    )

    it('stays for another try, on no other engine, when the site cannot be asked', async () => {
      const { session, original, ran, saved } = await page({ offline: true })
      expect(await session.resumeSaved(original, 'offer')).toBe(false)
      expect(ran).toEqual([])
      expect(await session.resumeOffer()).toMatchObject({ status: 'retry' })
      expect(saved.saved).toEqual(original)
    })
  })

  describe('when the engine dies under a live match', () => {
    /** A match resumed from `saved` and playing, whose engines the test ends. */
    async function live(saved = new MemorySavedMatches()) {
      tab({})
      saved.saved ??= savedMatch({ inputs: [] })
      greStore = offlineGreStore({ savedMatches: saved })
      const lifecycle = spyOn(analytics, 'trackBrowserLifecycle')
      const resume = spyOn(analytics, 'trackGameResume')
      const asked = spyOn(analytics, 'trackGameRecovery')
      const starts = spyOn(analytics, 'trackGameStart')
      const plans: recovery.ReplayPlan[] = []
      const deaths: Error[] = []
      const replay = spyOn(recovery, 'replayBrowserMatch').mockImplementation(
        async (_engine, _match, _config, plan) => {
          plans.push(plan)
          const death = deaths.shift()
          if (death) {
            throw death
          }
          const collector = new BrowserReplayCollector(config)
          for (const input of [...plan.prefix, ...plan.tail]) {
            collector.outgoing(input as Uint8Array)
          }
          return { ...replayed(), collector }
        },
      )
      spies.push(
        lifecycle,
        resume,
        asked,
        starts,
        replay,
        spyOn(router, 'reactNavigate').mockImplementation(() => {}),
      )
      const session = new GreSessionStore(
        null,
        () =>
          ({
            releaseId: config.engineBuild,
            createMatch: async () => {
              return {
                matchId: config.matchId,
                source: { ...openSource(), canSend: true, start() {}, send() {}, stop() {} },
              }
            },
            dispose() {},
            diagnostics: () => ({ failed: true, disposed: false }),
            failureCause: () => null,
            fetchCardMeta: async () => new Map(),
            catalogVersion: async () => 'catalog',
          }) as unknown as BrowserEngine,
        {
          store: greStore,
          saved,
          reportFailure,
          markers: new LiveMatchMarkers(fakeOrigin().page().marker),
          release: { reloadBeforeStart: () => false, reload: () => true },
        },
      )
      expect(await session.resumeSaved(saved.saved, 'offer')).toBe(true)
      for (const seen of [lifecycle, resume, asked, starts]) {
        seen.mockClear()
      }
      plans.length = 0
      return {
        session,
        saved,
        plans,
        deaths,
        lifecycle,
        resume,
        asked,
        starts,
        crash: (failure: Error = engineDeath()) =>
          (session as unknown as { failBrowser(error: Error): Promise<void> }).failBrowser(failure),
        async answer(msgId: number) {
          greStore.saver.framesFolded([
            { type: GREMessageType.ActionsAvailableReq, msgId, gameStateId: msgId },
          ])
          const bytes = await buildGreWrapper({ type: 15, gameStateId: msgId, respId: msgId })
          greStore.saver.framesSent(bytes)
          return bytes
        },
      }
    }
    const engineDeath = (detail: Partial<BrowserFailureDiagnostic> = {}) =>
      new BrowserEngineFailure('Maximum call stack size exceeded', {
        category: 'runtime',
        operation: 'send',
        kind: 'command-error',
        lastStage: 'match-started',
        ...detail,
      })
    const stages = (spy: { mock: { calls: unknown[][] } }) => spy.mock.calls.map(([name]) => name)

    it('carries the match on past the last answer, and a later crash gets its own retry', async () => {
      const game = await live()
      for (const [round, msgId] of [11, 12].entries()) {
        const last = await game.answer(msgId)
        const dying = game.session.config!.attemptId
        // A dead engine can fail twice before its save is read; that is still one crash.
        const crashing = Promise.all([game.crash(), game.crash()])
        const statuses: string[] = []
        const stop = game.session.subscribe(() =>
          statuses.push(game.session.snapshot().browserStatus),
        )
        await crashing
        stop()

        expect(statuses).toContain('The game engine stopped. Restoring your game…')
        expect(game.plans).toHaveLength(round + 1)
        expect(game.plans[round]!.tail).toEqual([last])
        expect(game.session.snapshot()).toMatchObject({
          browserPhase: 'active',
          browserStatus: '',
          browserRecovered: false,
          browserRecoveryAvailable: false,
        })
        expect(game.session.config!.attemptId).not.toBe(dying)
        expect(game.saved.saved).toMatchObject({ attemptId: game.session.config!.attemptId })
        expect(game.saved.saved!.inputs).toHaveLength(round + 1)
        expect(reportFailure).toHaveBeenCalledTimes(round + 1)
      }
      expect(stages(game.lifecycle)).toEqual([
        'auto-retry',
        'match-started',
        'auto-retry',
        'match-started',
      ])
      expect(game.lifecycle.mock.calls[1]![2]).toMatchObject({ reason: 'crash' })
      expect(stages(game.resume)).toEqual(['started', 'resumed', 'started', 'resumed'])
      expect(game.resume.mock.calls.every(([, , detail]) => detail?.via === 'crash')).toBe(true)
      expect(game.asked).not.toHaveBeenCalled()
      expect(game.starts).not.toHaveBeenCalled()
      game.session.clear()
    })

    it('shows the stopped panel when the retry dies at the same answer, with the save kept', async () => {
      const game = await live()
      const { matchId } = game.session.config!
      ;(
        game.session as unknown as { onBrowserEvent(event: BrowserEngineEvent): void }
      ).onBrowserEvent({
        event: 'ai-timeout',
        data: { decision: 'attack', seconds: 15, matchId },
        at: 0,
      })
      await game.answer(11)
      game.deaths.push(engineDeath())
      await game.crash()

      expect(game.lifecycle).toHaveBeenLastCalledWith(
        'failed',
        expect.anything(),
        expect.objectContaining({ aiTimeouts: 1 }),
      )
      expect(game.plans).toHaveLength(1)
      expect(game.session.snapshot()).toMatchObject({
        browserPhase: 'failed',
        browserRecoveryAvailable: true,
        browserRecoveryFailed: false,
      })
      expect(game.saved.saved).toMatchObject({ attemptId: game.session.config!.attemptId })
      expect(game.saved.saved!.inputs).toHaveLength(1)
      expect(stages(game.lifecycle)).toEqual(['auto-retry', 'failed'])
      expect(stages(game.resume)).toEqual(['started', 'failed'])
      expect(game.asked).not.toHaveBeenCalled()
      expect(reportFailure).toHaveBeenCalledTimes(2)
      game.session.clear()
    })

    it.each(['the same page', 'a reloaded page'])(
      'does not retry again on %s before the player answers',
      async (where) => {
        let game = await live()
        await game.answer(11)
        await game.crash()
        expect(game.session.snapshot().browserPhase).toBe('active')
        if (where === 'a reloaded page') {
          game = await live(game.saved)
        }
        game.plans.length = 0
        await game.crash()
        expect(game.plans).toHaveLength(0)
        expect(game.session.snapshot().browserPhase).toBe('failed')
        expect(game.saved.saved!.inputs).toHaveLength(1)
        game.session.clear()
      },
    )

    it('leaves a stall, a timed-out answer, a catalog failure and an incomplete save to the panel', async () => {
      for (const cause of ['stall', 'answer', 'catalog', 'save'] as const) {
        const game = await live(new MemorySavedMatches())
        if (cause === 'save') {
          spyOn(game.saved, 'append').mockRejectedValueOnce(new DOMException('full', 'QuotaError'))
        }
        await game.answer(11)
        await game.crash(
          engineDeath(
            cause === 'stall'
              ? { category: 'progress', kind: 'timeout' }
              : cause === 'answer'
                ? { kind: 'timeout' }
                : cause === 'catalog'
                  ? { category: 'catalog' }
                  : {},
          ),
        )
        expect(game.plans).toHaveLength(0)
        expect(game.session.snapshot().browserPhase).toBe('failed')
        expect(stages(game.lifecycle)).toEqual(['failed'])
        game.session.clear()
      }
    })

    it('retries a worker that fell silent', async () => {
      const game = await live()
      await game.answer(11)
      await game.crash(
        engineDeath({ category: 'heartbeat', operation: 'heartbeat', kind: 'timeout' }),
      )
      expect(game.plans).toHaveLength(1)
      expect(game.session.snapshot().browserPhase).toBe('active')
      game.session.clear()
    })

    it('says where a retry that replays differently went apart', async () => {
      const game = await live()
      await game.answer(11)
      const sequence = { phase: 'checkpoint', expected: 7, actual: 6 } as const
      game.deaths.push(
        new recovery.BrowserRecoveryError('differs', 'checkpoint-state-id-differs', sequence),
      )
      await game.crash()
      expect(game.resume.mock.calls.at(-1)).toMatchObject([
        'failed',
        {},
        { via: 'crash', reason: 'checkpoint-state-id-differs', sequence },
      ])
      game.session.clear()
    })

    it('still reports the crash when the player leaves before its save is read', async () => {
      const game = await live()
      await game.answer(11)
      const crashing = game.crash()
      await game.session.leave()
      await crashing
      expect(game.plans).toHaveLength(0)
      expect(game.session.snapshot().browserPhase).toBe('idle')
      expect(reportFailure).toHaveBeenCalledTimes(1)
    })

    it('Cancel during the retry keeps the save and is not a cancelled Recover', async () => {
      const game = await live()
      await game.answer(11)
      const retrying = new Promise<void>((resolve) => {
        const stop = game.session.subscribe(() => {
          if (game.session.snapshot().browserPhase === 'recovering') {
            stop()
            resolve()
          }
        })
      })
      const crashing = game.crash()
      await retrying
      await game.session.leave()
      await crashing
      expect(game.session.snapshot().browserPhase).toBe('idle')
      expect(game.saved.saved!.inputs).toHaveLength(1)
      expect(stages(game.lifecycle)).toEqual(['auto-retry', 'cancelled'])
      expect(game.asked).not.toHaveBeenCalled()
    })
  })

  it.each(['stored', 'read fails', 'commit fails'] as const)(
    'recovers a failed live game when storage is %s',
    async (storage) => {
      const values = tab(config)
      const saved = new MemorySavedMatches()
      const original = savedMatch()
      saved.saved = original
      greStore = offlineGreStore({ savedMatches: saved })
      const source = new BrowserMatchSource({ send() {} }, 'browser-recovered')
      source.start({ onOpen() {}, onReset() {}, onBatch() {}, onError() {}, onClose() {} })
      const session = new GreSessionStore(
        config,
        () =>
          ({
            releaseId: config.engineBuild,
            createMatch: async () => ({ matchId: source.matchId, source }),
            dispose() {},
            failureCause: () => null,
          }) as unknown as BrowserEngine,
        { store: greStore, saved, reportFailure },
      )
      const internal = session as unknown as {
        browserPhase: string
        browserRecovery: ReturnType<BrowserReplayCollector['snapshot']>
      }
      internal.browserPhase = 'failed'
      internal.browserRecovery = new BrowserReplayCollector(config).snapshot('failure')
      const resumeEvents = spyOn(analytics, 'trackGameResume')
      spies.push(resumeEvents, spyOn(recovery, 'replayBrowserMatch').mockResolvedValue(replayed()))
      if (storage === 'read fails') {
        spies.push(
          spyOn(saved, 'load').mockRejectedValueOnce(new DOMException('busy', 'UnknownError')),
        )
      }
      if (storage === 'commit fails') {
        spies.push(
          spyOn(saved, 'promote').mockRejectedValueOnce(
            new DOMException('full', 'QuotaExceededError'),
          ),
        )
      }
      expect(await session.recoverBrowser()).toBe(true)
      expect(session.snapshot().browserPhase).toBe('active')
      expect(session.config?.attemptId).not.toBe(config.attemptId)
      expect(analytics.statsId(session.config!)).toBe(analytics.statsId(config)!)
      const input = await buildGreWrapper({ type: 15, gameStateId: 12 })
      greStore.saver.framesSent(input)
      await greStore.saver.settled()
      if (storage === 'stored') {
        expect(await saved.load()).toMatchObject({
          attemptId: session.config?.attemptId,
          inputs: [input],
        })
        expect(resumeEvents).not.toHaveBeenCalled()
      } else {
        expect(await saved.load()).toEqual(original)
        expect(JSON.parse(values.get('forge:gre:lastMatchConfig')!)).toMatchObject({
          attemptId: original.attemptId,
          matchId: original.config.matchId,
        })
        expect(resumeEvents).toHaveBeenCalledTimes(1)
        expect(resumeEvents).toHaveBeenCalledWith('save-failed', expect.anything(), {
          gate: expect.anything(),
          reason: 'save-failed',
          error: storage === 'read fails' ? 'UnknownError' : 'QuotaExceededError',
        })
      }
      greStore.saver.sessionFinished('completed')
      await greStore.saver.settled()
      expect(await saved.load()).toBeNull()
      session.clear()
    },
  )

  it.each([
    'commit',
    'cancel before commit',
    'cancel after commit',
    'timeout before commit',
    'timeout after commit',
    'worker closes before commit',
    'worker closes after commit',
  ] as const)('keeps publication behind the save boundary (%s)', async (outcome) => {
    tab({})
    const documentEvents = new EventTarget()
    const previousDocument = Object.getOwnPropertyDescriptor(globalThis, 'document')
    Object.defineProperty(globalThis, 'document', { configurable: true, value: documentEvents })
    spies.push({
      mockRestore() {
        if (previousDocument) {
          Object.defineProperty(globalThis, 'document', previousDocument)
        } else {
          Reflect.deleteProperty(globalThis, 'document')
        }
      },
    })
    const saved = new MemorySavedMatches()
    const original = await trialSave()
    saved.saved = original
    greStore = offlineGreStore({ savedMatches: saved })
    const resume = spyOn(analytics, 'trackGameResume')
    const lifecycle = spyOn(analytics, 'trackBrowserLifecycle')
    const connect = spyOn(greStore, 'connectSource')
    const navigate = spyOn(router, 'reactNavigate').mockImplementation(() => {})
    const hiddenListeners = new Set<() => void>()
    const onHidden = spyOn(attemptVisibility, 'onHidden').mockImplementation((listener) => {
      hiddenListeners.add(listener)
      return () => {
        hiddenListeners.delete(listener)
      }
    })
    const replay = spyOn(recovery, 'replayBrowserMatch').mockImplementation(
      async (_engine, _match, active) => {
        _match.source.start({ onOpen() {}, onReset() {}, onBatch() {}, onError() {}, onClose() {} })
        const collector = new BrowserReplayCollector(active)
        original.inputs.forEach((bytes) => collector.outgoing(bytes))
        return {
          collector,
          history: [],
          batches: [],
          frames: new FrameChain(),
          request: null,
          checkpoint: original.checkpoint,
        }
      },
    )
    spies.push(resume, lifecycle, onHidden, connect, navigate, replay)
    const promote = saved.promote.bind(saved)
    let entered!: () => void
    let release!: () => void
    const queued = new Promise<void>((resolve) => {
      entered = resolve
    })
    const permit = new Promise<void>((resolve) => {
      release = resolve
    })
    const commitWon = outcome.endsWith('after commit')
    saved.promote = async (...args) => {
      if (commitWon) {
        await promote(...args)
      }
      entered()
      await permit
      if (!commitWon) {
        await promote(...args)
      }
    }
    const source = new BrowserMatchSource({ send() {} }, config.matchId)
    const dispose = mock(() => source.stop())
    const engine = {
      releaseId: destinationEngine,
      createMatch: async () => ({ matchId: config.matchId, source }),
      dispose,
      failureCause: () => null,
    } as unknown as BrowserEngine
    const session = new GreSessionStore(null, () => engine, {
      store: greStore,
      reportFailure,
      markers: new LiveMatchMarkers(fakeOrigin().page().marker),
      saved,
      crossBuildResume: true,
      releases: releasesWith(async () => destinationEngine),
    })
    const resuming = session.resumeSaved(original, 'offer')
    await queued
    expect(session.snapshot().browserPhase).toBe('recovering')
    expect(connect).not.toHaveBeenCalled()
    expect(resume.mock.calls.map(([event]) => event)).toEqual(['started'])
    if (outcome.startsWith('cancel')) {
      await session.leave()
    } else if (outcome.startsWith('timeout')) {
      // Deliver the host's timeout while IndexedDB's completion is still held.
      const running = session as unknown as { browserRecoveryController: AbortController }
      running.browserRecoveryController.abort(new Error('Recovery took too long.'))
    } else if (outcome.startsWith('worker closes')) {
      source.receiveClose()
    }
    const activates = outcome === 'commit' || outcome === 'timeout after commit'
    if (!activates) {
      release()
      expect(await resuming).toBe(false)
      expect(session.snapshot().browserPhase).toBe('idle')
      expect(connect).not.toHaveBeenCalled()
      if (!commitWon) {
        expect(saved.saved).toEqual(original)
      } else {
        expect(saved.saved?.config).toMatchObject({
          matchId: config.matchId,
          engineBuild: destinationEngine,
        })
        expect(saved.saved?.attemptId).not.toBe(original.attemptId)
      }
      if (outcome.startsWith('worker closes')) {
        expect(resume).toHaveBeenLastCalledWith(
          'failed',
          expect.anything(),
          expect.objectContaining({ reason: 'replayed-match-closed' }),
        )
        if (commitWon) {
          expect(await session.resumeOffer()).toMatchObject({
            status: 'retry',
            saved: { attemptId: saved.saved?.attemptId },
          })
        }
      } else if (outcome === 'timeout before commit') {
        expect(resume).toHaveBeenLastCalledWith(
          'failed',
          expect.anything(),
          expect.objectContaining({ reason: 'replay-timeout' }),
        )
      }
      return
    }
    release()
    expect(await resuming).toBe(true)
    expect(session.snapshot().browserPhase).toBe('active')
    expect(dispose).not.toHaveBeenCalled()
    expect(connect).toHaveBeenCalledTimes(1)
    expect(saved.saved?.attemptId).not.toBe(original.attemptId)
    expect(saved.saved?.config).toMatchObject({
      matchId: config.matchId,
      engineBuild: destinationEngine,
    })
    expect(session.config?.attemptId).toBe(saved.saved?.attemptId)
    const input = await buildGreWrapper({ type: 15, gameStateId: 12 })
    greStore.saver.framesSent(input)
    await greStore.saver.settled()
    expect(saved.saved?.inputs.at(-1)).toEqual(input)
    Object.defineProperty(greStore, 'isBrowserBoardReady', { get: () => true })
    hiddenListeners.forEach((listener) => listener())
    documentEvents.dispatchEvent(new Event('freeze'))
    documentEvents.dispatchEvent(new Event('resume'))
    globalThis.dispatchEvent(new Event('pagehide'))
    const destinationAttempt = session.config!.attemptId!
    expect(
      lifecycle.mock.calls
        .filter(
          ([stage, context]) =>
            (stage === 'page-exit' || stage === 'page-freeze' || stage === 'page-resume') &&
            context.matchId === config.matchId,
        )
        .map(([stage, context, detail]) => [context.attemptId, detail?.via ?? stage]),
    ).toEqual([
      [destinationAttempt, 'hidden'],
      [destinationAttempt, 'page-freeze'],
      [destinationAttempt, 'page-resume'],
      [destinationAttempt, 'pagehide'],
    ])
    session.clear()
  })

  it('preserves a rejected cross-build save and does not replay it again after reload', async () => {
    const navigate = spyOn(router, 'reactNavigate').mockImplementation(() => {})
    const resume = spyOn(analytics, 'trackGameResume')
    const replay = spyOn(recovery, 'replayBrowserMatch').mockRejectedValue(
      new recovery.BrowserRecoveryError('Different board', 'state-differs'),
    )
    spies.push(navigate, resume, replay)
    const saved = new MemorySavedMatches()
    saved.saved = await trialSave()
    const before = structuredClone(saved.saved)
    const dispose = mock(() => {})
    const engine = {
      releaseId: destinationEngine,
      createMatch: async () => ({ matchId: config.matchId, source: openSource() }),
      dispose,
    } as unknown as BrowserEngine
    const open = (releaseId = destinationEngine, tabConfig?: null) =>
      new GreSessionStore(tabConfig, () => Object.assign(engine, { releaseId }), {
        store: greStore,
        reportFailure,
        markers: new LiveMatchMarkers(fakeOrigin().page().marker),
        saved,
        crossBuildResume: true,
        releases: releasesWith(async () => releaseId),
      })
    const rejected = open()
    await settle(rejected)
    expect(saved.saved).toEqual(before)
    expect(dispose).toHaveBeenCalledTimes(1)
    expect(resume).toHaveBeenLastCalledWith(
      'failed',
      expect.anything(),
      expect.objectContaining({ reason: 'state-differs', crossBuild: true }),
    )
    expect(await rejected.resumeOffer()).toMatchObject({ status: 'incompatible' })
    const offline = new GreSessionStore(null, undefined, {
      store: greStore,
      saved,
      reportFailure,
      releases: releasesWith(async () => {
        throw new Error('offline')
      }),
    })
    expect(await offline.resumeOffer()).toMatchObject({
      status: 'check',
      saved: { attemptId: before?.attemptId },
    })
    await settle(open())
    expect(replay).toHaveBeenCalledTimes(1)
    expect(saved.saved).toEqual(before)
    expect(resume).toHaveBeenLastCalledWith(
      'failed',
      expect.anything(),
      expect.objectContaining({ reason: 'cross-build-already-tried', crossBuild: true }),
    )
    replay.mockResolvedValueOnce(replayed())
    const connect = spyOn(greStore, 'connectSource').mockImplementation(() => {})
    spies.push(connect)
    // A failed resume ended on the setup page, so the player takes its offer.
    const compatible = open(sourceEngine, null)
    await compatible.resumeSaved(saved.saved!, 'offer')
    expect(replay).toHaveBeenCalledTimes(2)
    expect(replay.mock.calls.at(-1)?.[3].crossBuildTo).toBeUndefined()
    expect(compatible.snapshot().browserPhase).toBe('active')
    compatible.clear()
  })

  it('letting a saved match go leaves it and forgets it', async () => {
    const resume = spyOn(analytics, 'trackGameResume')
    const lifecycle = spyOn(analytics, 'trackBrowserLifecycle')
    spies.push(resume, lifecycle)
    const saved = new MemorySavedMatches()
    saved.saved = savedMatch()
    const session = new GreSessionStore(null, undefined, { store: greStore, reportFailure, saved })
    const offered = (await session.resumeOffer())?.saved
    expect(offered?.attemptId).toBe('attempt-saved')

    await session.declineSaved(offered!)
    expect(resume).toHaveBeenCalledWith(
      'declined',
      expect.objectContaining({ attemptId: 'attempt-saved' }),
      expect.objectContaining({ via: 'offer', turn: 3 }),
    )
    expect(lifecycle).toHaveBeenCalledWith(
      'left',
      expect.objectContaining({ attemptId: 'attempt-saved' }),
      {},
    )
    expect(saved.saved).toBeNull()
    expect(await session.resumeOffer()).toBeNull()
  })
})
