import { afterEach, beforeEach, expect, spyOn, test } from 'bun:test'
import { GameHealthInputSchema, REFUSALS } from '@contract/game-health'
import { ActionType, GREMessageType, ZoneType } from '@engine/generated/gre'
import { BrowserReplayCollector } from '@engine/replay/browser-replay-collector'
import type { BrowserFailureDiagnostic } from '@shared/observability/analytics'
import * as analytics from '@shared/observability/analytics'
import { sessionStore } from '@shared/browser-storage'
import * as device from '@shared/device-id'
import { deviceId } from '@shared/device-id'
import * as router from '@shared/router'
import { FakeSource } from '../testing/fake-source'
import { availableActions, fullGameState } from '../testing/gre-test-frames'
import { fakeOrigin } from '../testing/live-match-origin'
import { offlineGreStore } from '../testing/offline-match'
import {
  BrowserDeckRejected,
  BrowserEngineFailure,
  type BrowserEngine,
} from '../worker/browser-engine'
import type { BrowserEngineEvent } from '../worker/browser-match-source'
import * as recovery from '../worker/browser-match-recovery'
import * as browserRelease from '../worker/browser-release'
import { FrameChain } from '../worker/frame-chain'
import { featureGates, GateAnswers } from '@shared/release/feature-gates'
import { LiveMatchMarkers } from './browser-match-marker'
import {
  deckImportHealth,
  gameHealth,
  resetDeckImportHealthForTest,
  sendGameHealth,
  type FaultReason,
} from './game-health'
import { GreSessionStore } from './gre-session'
import type { GreStore } from './gre-store'
import { MemorySavedMatches } from './saved-match'
import type { GreStartConfig } from './start'

const COMMON = [
  ...['event', 'page_release', 'browser', 'browser_version', 'os', 'device'],
  ...['game_type', 'seats', 'people'],
]
const FIELDS: Record<string, string[]> = {
  'game.ready': [...COMMON, 'load_ms', 'engine', 'device_id', 'download_wait'],
  'game.failed': [
    ...COMMON,
    'phase',
    'reason',
    'saved',
    'first_in_tab',
    'match_id',
    'device_id',
    'download_wait',
  ],
  'game.ended': [...COMMON, 'result', 'turn', 'max_wait_ms', 'waits_10s', 'waits_30s', 'waits_60s'],
  'game.slow': [...COMMON, 'turn', 'hidden', 'match_id'],
}

const size = { seats: 2, people: 1 }
const MATCH = 'browser-00000000-0000-4000-8000-000000000000'

type Message = Record<string, unknown>
let sent: Message[]
let store: GreStore
let saved: MemorySavedMatches
let source: FakeSource
let session: GreSessionStore
/** What the engine tells while it makes a match. */
let starting: [string, unknown?][]
/** What the next engines do instead of making or replaying a match. */
let deaths: Error[]
let engineFailed: boolean
let spies: { mockRestore(): void }[]
/** The session's engine tells what it does. */
let engineSays: (event: BrowserEngineEvent) => void

const death = (detail: Partial<BrowserFailureDiagnostic> = {}) =>
  new BrowserEngineFailure('The engine stopped', {
    category: 'runtime',
    operation: 'send',
    kind: 'command-error',
    lastStage: 'match-started',
    ...detail,
  })

function newSession(config: GreStartConfig | null = null) {
  return new GreSessionStore(
    config,
    (onEvent) => {
      engineSays = onEvent
      return {
        releaseId: 'engine-a',
        createMatch: async (...[, , , , matchId]: Parameters<BrowserEngine['createMatch']>) => {
          starting.forEach(([event, data]) => engineSays({ event, data, at: 0 }))
          const failure = deaths.shift()
          engineFailed = failure !== undefined
          if (failure) {
            throw failure
          }
          source = new FakeSource()
          source.canSend = true
          Object.assign(source, { interrupted: new AbortController().signal })
          return { matchId, source }
        },
        dispose() {},
        diagnostics: () => ({ failed: engineFailed, disposed: false }),
        failureCause: () => null,
        fetchCardMeta: async () => new Map(),
        catalogVersion: async () => 'catalog',
        validatePuzzle: async () => ({ status: 'Loaded' }),
      } as unknown as BrowserEngine
    },
    {
      store,
      saved,
      reportFailure: () => {},
      markers: new LiveMatchMarkers(fakeOrigin().page().marker),
      release: { reloadBeforeStart: () => false, reload: () => true },
    },
  )
}

beforeEach(() => {
  sent = []
  deaths = []
  engineFailed = false
  starting = []
  sessionStore.removeItem('forgeweb:health:lost-on')
  saved = new MemorySavedMatches()
  store = offlineGreStore({ savedMatches: saved })
  spies = [
    spyOn(browserRelease, 'getBrowserRelease').mockResolvedValue({
      releaseId: 'engine-a',
    } as browserRelease.BrowserRelease),
    spyOn(device, 'deviceIdOrigin').mockReturnValue({ created: false, storage: 'persistent' }),
    spyOn(router, 'reactNavigate').mockImplementation(() => {}),
    spyOn(gameHealth, 'send').mockImplementation((message) => void sent.push({ ...message })),
    spyOn(recovery, 'replayBrowserMatch').mockImplementation(async (_engine, _match, config) => ({
      collector: new BrowserReplayCollector(config),
      batches: [],
      frames: new FrameChain(),
      request: null,
      history: [],
      checkpoint: null,
    })),
  ]
  session = newSession()
})

afterEach(() => {
  session.clear()
  store.clearSession()
  spies.forEach((spy) => spy.mockRestore())
  // Whatever a test sent carries the listed fields, all of them and no other, and the server takes it.
  for (const message of sent) {
    const refused = REFUSALS.some((reason) => reason === message['reason'])
    const fields = FIELDS[String(message['event'])]!.filter((f) => !refused || f !== 'device_id')
    // Only the page that runs the engine reports its start details; only a guest's names a route.
    const listed = fields.filter(
      (f) => (f !== 'engine' && f !== 'download_wait') || message[f] !== undefined,
    )
    if (message['route']) {
      listed.push('route')
    }
    expect(Object.keys(message).sort()).toEqual(listed.sort())
    const checked = GameHealthInputSchema.safeParse({ ...message, page_release: 'abcdef1' })
    expect(checked.error?.issues).toBeUndefined()
  }
})

const outcomes = () =>
  sent.map(({ event, phase, reason, saved }) =>
    event === 'game.failed' ? [event, phase, reason, saved] : event,
  )

async function start(config: GreStartConfig = {}) {
  session.startBrowser(
    { gameType: 'constructed', seat1Deck: '60 Forest', seat2Deck: '60 Mountain', ...config },
    false,
  )
  await connect()
}

/** Launches the session's match the way the match view does, its automatic restart included. */
async function connect() {
  const config = session.config!
  try {
    await session.connectBrowser(config)
  } catch {
    const restart = session.restartOf(config)
    if (restart) {
      await session.connectBrowser(restart).catch(() => {})
    }
  }
}

/** The engine puts a decision to the player. */
function decide(turnNumber: number) {
  source.sink!.onBatch({
    byteLength: 0,
    messages: [
      fullGameState(turnNumber, {
        turnInfo: { turnNumber },
        zones: [{ zoneId: 31, type: ZoneType.Hand, ownerSeatId: 1, objectInstanceIds: [100] }],
        gameObjects: [{ instanceId: 100, grpId: 10, ownerSeatId: 1, controllerSeatId: 1 }],
      }),
      availableActions(turnNumber, turnNumber, [{ actionType: ActionType.Pass }]),
    ],
  })
}

const crash = (failure: Error = death()) => {
  engineFailed = true
  return (session as unknown as { failBrowser(error: Error): Promise<void> }).failBrowser(failure)
}

const end = () =>
  (store as unknown as { events: { emit(...event: unknown[]): void } }).events.emit(
    'gameEnded',
    null,
    9,
  )

test('a game that plays through sends ready and ended once each', async () => {
  await start()
  expect(sent).toEqual([])
  decide(1)
  decide(2)
  end()
  end()
  // The engine may still fall over behind the result: that game is over, not lost.
  await crash()
  expect(outcomes()).toEqual(['game.ready', 'game.ended'])
  expect(sent[1]).toMatchObject({ turn: 9, game_type: 'constructed', ...size })
})

test('a real start passes on what its engine tells', async () => {
  await start()
  decide(1)
  expect(sent.pop()).toMatchObject({ event: 'game.ready', engine: 'running' })
  starting = [['engine-created'], ['engine-files', { saved: false }]]
  await start()
  decide(1)
  expect(sent.pop()).toMatchObject({ event: 'game.ready', engine: 'downloaded' })
})

test('every message of a game carries the feature gates that game started with', async () => {
  const answers = new GateAnswers<string>(
    new Map([['example', { on: true, sent: 'on' }]]),
  ) as unknown as GateAnswers<never>
  const asked = new Set<string | undefined>()
  spies.push(
    spyOn(featureGates, 'forGame').mockImplementation((game) => (asked.add(game), answers)),
  )
  await start()
  decide(1)
  end()
  expect(outcomes()).toEqual(['game.ready', 'game.ended'])
  expect([...asked]).toEqual([analytics.statsId(session.config!)])
  for (const message of sent) {
    expect(message['gates']).toEqual({ example: 'on' })
    delete message['gates']
  }
})

test('a failure keeps its feature gates when the retry starts without the stopped one', () => {
  const on = new GateAnswers<string>(
    new Map([['example', { on: true, sent: 'on' }]]),
  ) as unknown as GateAnswers<never>
  const gates = spyOn(featureGates, 'forGame').mockReturnValue(on)
  spies.push(gates)
  const game = { statsId: crypto.randomUUID(), matchId: MATCH, gameType: 'constructed', size }
  gameHealth.launching(game)
  gameHealth.retrying(game, 'asset')
  gates.mockReturnValue(new GateAnswers())
  gameHealth.ready(game)
  expect(sent.map(({ event, gates }) => [event, gates])).toEqual([
    ['game.failed', { example: 'on' }],
    ['game.ready', undefined],
  ])
  delete sent[0]!['gates']
})

test('a game that ended says how, and a player who gave up conceded', async () => {
  const over = (viewerResult?: string, conceding = false) => {
    const { events } = store as unknown as { events: { emit(...event: unknown[]): void } }
    if (conceding) {
      events.emit('conceding')
    }
    events.emit('gameEnded', viewerResult ? { viewerResult } : null, 9)
  }
  const ends: [Parameters<typeof over>, string][] = [
    [['loss', true], 'conceded'],
    // The last game's concession says nothing about this one.
    [['loss'], 'loss'],
    [['win'], 'win'],
    // The other side was dead before the concession reached the engine.
    [['win', true], 'win'],
    [['draw'], 'draw'],
    [[], 'unknown'],
  ]
  for (const [ending, result] of ends) {
    await start()
    decide(1)
    over(...ending)
    expect(sent.at(-1)).toMatchObject({ event: 'game.ended', result })
  }
})

test('End Match on a game being played is a concession, and only the health count hears of it', async () => {
  const complete = spyOn(analytics, 'trackGameComplete')
  spies.push(complete)
  const clock = spyOn(performance, 'now').mockReturnValue(1000)
  spies.push(clock)
  await start()
  decide(3)
  clock.mockReturnValue(2000)
  ;(store as unknown as { events: { emit(event: string): void } }).events.emit('responseSent')
  clock.mockReturnValue(32_000)
  decide(4)
  const engine = source
  await session.leave()
  expect(outcomes()).toEqual(['game.ready', 'game.ended'])
  expect(sent[1]).toMatchObject({ result: 'conceded', turn: 4, max_wait_ms: 30_000, waits_30s: 1 })
  expect(engine.sent).toEqual([])
  expect(complete).not.toHaveBeenCalled()

  // The result screen, a board that never loaded and a broken game have nothing to concede.
  sent = []
  await start()
  decide(1)
  end()
  await session.leave()
  expect(outcomes()).toEqual(['game.ready', 'game.ended'])
  expect(sent[1]).toMatchObject({ result: 'unknown' })
  sent = []
  await start()
  await session.leave()
  expect(sent).toEqual([])
  await start()
  decide(1)
  deaths = [death({ category: 'worker' })]
  await crash()
  await session.leave('result')
  expect(session.config).toBeNull()
  const lost = ['game.ready', ['game.failed', 'play', expect.any(String), false]]
  expect(outcomes()).toEqual(lost)
  // The player does not wait for the crashed game's retry.
  sent = []
  await start()
  decide(1)
  const claim = Promise.withResolvers<null>()
  spies.push(spyOn(store.saver, 'claimCrashRetry').mockReturnValue(claim.promise))
  const crashed = crash()
  await session.leave('result')
  expect(session.config).toBeNull()
  claim.resolve(null)
  await crashed
  expect(outcomes()).toEqual(lost)
})

test('leaving a solo board retires the match once and keeps its position for the result', async () => {
  const lifecycle = spyOn(analytics, 'trackBrowserLifecycle')
  const complete = spyOn(analytics, 'trackGameComplete')
  const saver = spyOn(store.saver, 'sessionFinished')
  spies.push(lifecycle, complete, saver)
  await start()
  decide(3)
  const config = session.config!
  const engine = source
  saver.mockClear()
  expect(await session.leave('result')).toBe(true)
  expect(session.snapshot()).toMatchObject({ browserPhase: 'left', config })
  expect(store.turnNumber).toBe(3)
  expect(store.gameOver).toBe(false)
  expect(engine.stopped).toBe(true)
  expect(engine.sent).toEqual([])
  expect(saver.mock.calls).toEqual([['left']])
  expect(outcomes()).toEqual(['game.ready', 'game.ended'])
  expect(sent[1]).toMatchObject({ result: 'conceded' })
  expect(lifecycle.mock.calls.filter(([event]) => event === 'left')).toHaveLength(1)
  expect(complete).not.toHaveBeenCalled()

  const launchKey = session.snapshot().launchKey
  expect(await session.connectBrowser(config)).toBe(config.matchId!)
  expect(session.snapshot()).toMatchObject({ browserPhase: 'left', launchKey, config })

  expect(await session.playAgain()).toBe(true)
  expect(session.snapshot()).toMatchObject({ browserPhase: 'idle' })
  expect(session.config?.matchId).not.toBe(config.matchId!)
  await connect()
  decide(1)
  expect(source).not.toBe(engine)
  expect(await session.leave('result')).toBe(true)
  expect(session.snapshot().browserPhase).toBe('left')
  expect(await session.leave('result')).toBe(true)
  expect(session.config).toBeNull()
  expect(lifecycle.mock.calls.filter(([event]) => event === 'left')).toHaveLength(2)
  expect(complete).not.toHaveBeenCalled()
})

test('leave skips the result for an unready, broken or finished board', async () => {
  await start()
  await session.leave('result')
  expect(session.config).toBeNull()
  expect(source.stopped).toBe(true)

  await start()
  decide(1)
  engineFailed = true
  await session.leave('result')
  expect(session.config).toBeNull()
  expect(source.stopped).toBe(true)

  await start()
  decide(1)
  source.sink!.onBatch({
    byteLength: 0,
    messages: [{ type: GREMessageType.IntermissionReq, intermissionReq: {} }],
  })
  expect(store.gameOver).toBe(true)
  await session.leave('result')
  expect(session.config).toBeNull()
})

test.each(['puzzle', 'draft', 'sealed'] as const)(
  'leaving a running %s keeps its direct exit',
  async (gameType) => {
    await start({ gameType })
    decide(1)
    await session.leave('result')
    expect(session.config).toBeNull()
  },
)

test.each([
  { format: 'commander', twoHeadedGiant: false },
  { format: 'commander-2hg', twoHeadedGiant: true },
  { format: 'commander-archenemy', archenemy: true },
])(
  'a $format game against three computers says its kind and how many play',
  async ({ format, ...variant }) => {
    await start({
      gameType: 'commander',
      ...variant,
      additionalAiDecks: ['60 Swamp', '60 Island'],
    })
    decide(1)
    end()
    const four = { game_type: format, seats: 4, people: 1 }
    expect(sent).toMatchObject([four, four])
  },
)

test('a Two-Headed Giant start that fails twice sends one failure in that format', async () => {
  deaths = [death({ operation: 'start' }), death({ operation: 'start', category: 'asset' })]
  await start({
    gameType: 'commander',
    twoHeadedGiant: true,
    additionalAiDecks: ['60 Swamp', '60 Island'],
  })
  expect(outcomes()).toEqual([['game.failed', 'start', 'asset', false]])
  expect(sent[0]).toMatchObject({ game_type: 'commander-2hg', match_id: session.config!.matchId })
})

test('a failure names the browser only when its id outlives the page', () => {
  const lose = () => {
    const game = { statsId: crypto.randomUUID(), matchId: MATCH, gameType: 'constructed', size }
    gameHealth.failed(game, 'runtime')
    return sent.at(-1)!
  }
  expect(lose()['device_id']).toBe(deviceId())

  spies.push(spyOn(device, 'deviceIdOrigin').mockReturnValue({ created: true, storage: 'memory' }))
  expect(lose()).not.toHaveProperty('device_id')
  sent.pop()
})

test('a start its automatic retry saved sends the failure, marked saved, and ready', async () => {
  deaths = [death({ operation: 'start', category: 'asset' })]
  await start()
  expect(sent).toEqual([])
  decide(1)
  expect(outcomes()).toEqual([['game.failed', 'start', 'asset', true], 'game.ready'])
})

test('only the first game a tab loses is marked, whatever was saved, refused or the host’s before', () => {
  const fail = (reason: FaultReason) => {
    const game = { statsId: crypto.randomUUID(), matchId: MATCH, gameType: 'constructed', size }
    gameHealth.launching(game)
    gameHealth.failed(game, reason)
  }
  const rescued = { statsId: crypto.randomUUID(), matchId: MATCH, gameType: 'constructed', size }
  gameHealth.launching(rescued)
  gameHealth.retrying(rescued, 'asset')
  gameHealth.ready(rescued)
  gameHealth.refused({ ...rescued, statsId: crypto.randomUUID() }, 'stale-release')
  fail('host')
  fail('runtime')
  fail('runtime')
  // The tab lost its last game on another release.
  sessionStore.setItem('forgeweb:health:lost-on', 'before')
  fail('asset')
  expect(
    sent
      .filter((message) => message['event'] === 'game.failed')
      .map((message) => message['first_in_tab']),
  ).toEqual([false, false, false, true, false, true])
})

test('a game lost while offline leaves the mark to the next one', () => {
  const online = Object.getOwnPropertyDescriptor(navigator, 'onLine')
  const connect = (value: boolean) =>
    Object.defineProperty(navigator, 'onLine', { value, configurable: true })
  spies.push({
    mockRestore: () =>
      online
        ? Object.defineProperty(navigator, 'onLine', online)
        : Reflect.deleteProperty(navigator, 'onLine'),
  })
  connect(false)
  const lose = (reason: FaultReason) =>
    gameHealth.failed(
      { statsId: crypto.randomUUID(), matchId: MATCH, gameType: 'constructed', size },
      reason,
    )
  lose('connection')
  connect(true)
  lose('runtime')
  lose('runtime')
  expect(sent.map((message) => message['first_in_tab'])).toEqual([true, true, false])
})

test('a start cancelled after its retry connected is a failed start', async () => {
  deaths = [death({ operation: 'start', category: 'asset' })]
  await start()
  await session.leave()
  expect(outcomes()).toEqual([['game.failed', 'start', 'asset', false]])
})

test('the longest wait includes the crash that interrupted it', async () => {
  const clock = spyOn(performance, 'now').mockReturnValue(1000)
  spies.push(clock)
  const answer = () =>
    (store as unknown as { events: { emit(event: string): void } }).events.emit('responseSent')
  const crashedGame = async (back: () => void) => {
    clock.mockReturnValue(1000)
    await start()
    decide(1)
    clock.mockReturnValue(2000)
    answer()
    clock.mockReturnValue(20_000)
    await crash()
    clock.mockReturnValue(32_000)
    back()
    end()
    return sent.at(-1)
  }
  expect(await crashedGame(() => decide(2))).toMatchObject({ max_wait_ms: 30_000 })
  // The replayed answer ends the game.
  expect(await crashedGame(() => {})).toMatchObject({ max_wait_ms: 30_000 })
  // The next game starts from nothing.
  await start()
  decide(1)
  end()
  expect(sent.at(-1)).toMatchObject({ max_wait_ms: 0 })
})

test('a crash the retry saved is one failure, and the game that goes on is no new start', async () => {
  await start()
  decide(1)
  await crash()
  expect(outcomes()).toEqual(['game.ready'])
  decide(1)
  decide(2)
  expect(outcomes()).toEqual(['game.ready', ['game.failed', 'play', 'runtime', true]])
  end()
  expect(outcomes().at(-1)).toBe('game.ended')
  expect(sent).toHaveLength(3)
})

test('a game is lost once, also when Recover game brings it back', async () => {
  await start()
  decide(1)
  deaths = [death({ category: 'worker' })]
  await crash()
  const lost = ['game.ready', ['game.failed', 'play', expect.any(String), false]]
  expect(outcomes()).toEqual(lost)

  expect(session.snapshot().browserRecoveryAvailable).toBe(true)
  expect(await session.recoverBrowser()).toBe(true)
  decide(1)
  await crash()
  expect(outcomes()).toEqual(lost)
})

test('a crash on the answer that ends the game is still reported when the retry finishes it', async () => {
  await start()
  decide(1)
  await crash()
  end()
  expect(outcomes()).toEqual(['game.ready', ['game.failed', 'play', 'runtime', true], 'game.ended'])
})

test('a crash whose retry the player does not wait for is a lost game', async () => {
  await start()
  decide(1)
  void crash()
  dispatchEvent(new Event('pagehide'))
  const lost = ['game.ready', ['game.failed', 'play', 'runtime', false]]
  expect(outcomes()).toEqual(lost)

  // Another game starts while the crashed one still waits for its save.
  sent = []
  const claim = Promise.withResolvers<null>()
  await start()
  decide(1)
  spies.push(spyOn(store.saver, 'claimCrashRetry').mockReturnValue(claim.promise))
  const crashed = crash()
  await start()
  claim.resolve(null)
  await crashed
  decide(1)
  expect(outcomes()).toEqual([...lost, 'game.ready'])
})

test('a game resumed on a new page is no new start, and its crash still counts', async () => {
  await start()
  decide(1)
  await store.saver.settled()
  sent = []
  store.clearSession('interrupted')
  store = offlineGreStore({ savedMatches: saved })
  session = newSession()
  expect(await session.resumeSaved(saved.saved!, 'reload')).toBe(true)
  decide(1)
  expect(sent).toEqual([])

  deaths = [death()]
  await crash()
  expect(outcomes()).toEqual([['game.failed', 'play', expect.any(String), false]])
})

test('a start refused before play sends its reason once', async () => {
  deaths = [new BrowserDeckRejected(1, 'invalid', 'Not a deck')]
  await start()
  session.startBrowser({ gameType: 'constructed', seat1Deck: 'a', seat2Deck: 'b' }, false)
  session.rejectUnsupportedBrowser()
  session.rejectUnsupportedBrowser()
  expect(outcomes()).toEqual([
    ['game.failed', 'start', 'deck-rejected', false],
    ['game.failed', 'start', 'unsupported', false],
  ])
})

test('a linked position counts like any other game, and reaches no other statistics', async () => {
  const position = {
    privateMatch: true,
    gameType: 'puzzle',
    challengeId: 'position',
    puzzleText: '[state]',
  } as const
  const umami = spyOn(analytics, 'trackBrowserLifecycle')
  spies.push(umami)
  await start(position)
  decide(1)
  end()
  expect(outcomes()).toEqual(['game.ready', 'game.ended'])
  expect(sent[0]).toMatchObject({ game_type: 'puzzle' })

  sent = []
  deaths = [death({ operation: 'start', category: 'asset' })]
  await start(position)
  dispatchEvent(new Event('pagehide'))
  await start(position)
  decide(1)
  await crash()
  await crash()
  expect(outcomes()).toEqual([
    ['game.failed', 'start', 'asset', false],
    'game.ready',
    ['game.failed', 'play', 'runtime', false],
  ])
  expect(umami.mock.calls.filter(([, { gameType }]) => gameType === 'puzzle')).toEqual([])
})

test('a game over before its first decision is no start', async () => {
  await start()
  end()
  expect(sent).toEqual([])
})

test('only a production visit that is no smoke test sends, as one beacon', () => {
  const visit = (href: string, production = true, event = 'game.ready') => {
    const beacons: unknown[][] = []
    const items = new Map<string, string>()
    sendGameHealth(
      { event },
      {
        location: { href, hostname: new URL(href).hostname },
        sessionStorage: {
          getItem: (key) => items.get(key) ?? null,
          setItem: (key, value) => void items.set(key, value),
        },
        navigator: { sendBeacon: (...call) => beacons.push(call) > 0 },
      },
      production,
    )
    return beacons
  }
  expect(visit('https://forgeweb.app/match/constructed')).toEqual([
    ['/api/game-health', '{"event":"game.ready"}'],
  ])
  expect(visit('https://forgeweb.app/match/constructed', true, 'table.trace')).toEqual([
    ['/api/table-trace', '{"event":"table.trace"}'],
  ])
  expect(visit('https://forgeweb.app/match/constructed?traffic=smoke')).toEqual([])
  expect(visit('https://preview.forgeweb.app/match/constructed')).toEqual([])
  expect(visit('https://forgeweb.app/match/constructed', false)).toEqual([])
})

test('each deck import result is told once per page, with nothing about the list', () => {
  resetDeckImportHealthForTest()
  const told: Message[] = []
  const send = (message: object) => void told.push(message as Message)
  deckImportHealth('broke', 'checker_failed', send)
  deckImportHealth('broke', 'checker_failed', send)
  deckImportHealth('refused', undefined, send)
  deckImportHealth('link', undefined, send)
  deckImportHealth('opened', undefined, send)
  resetDeckImportHealthForTest()
  expect(told.map(({ result, reason }) => [result, reason])).toEqual([
    ['broke', 'checker_failed'],
    ['refused', undefined],
    ['link', undefined],
    ['opened', undefined],
  ])
  const common = ['event', 'page_release', 'browser', 'browser_version', 'os', 'device', 'result']
  for (const message of told) {
    const known = { ...message, page_release: 'abcdef1' }
    expect(GameHealthInputSchema.safeParse(known).success).toBe(true)
    expect(Object.keys(message).filter((key) => key !== 'reason')).toEqual(common)
  }
})

test('a game tells the route its guest has when the message is sent', () => {
  const link: { route?: 'direct' | 'forwarded' } = {}
  const game = { statsId: 'routed', matchId: MATCH, gameType: 'commander', size, link }
  gameHealth.launching(game)
  link.route = 'direct'
  gameHealth.ready(game)
  link.route = 'forwarded'
  gameHealth.failed(game, 'connection')
  expect(sent.map(({ event, route }) => [event, route])).toEqual([
    ['game.ready', 'direct'],
    ['game.failed', 'forwarded'],
  ])
})

test('ready says whether the engine was running, or started from saved or downloaded files', () => {
  const game = (statsId: string) => ({ statsId, gameType: 'commander', size })
  const engineOf = (statsId: string, events: [string, unknown?][], asked = true) => {
    gameHealth.launching(game(statsId))
    if (asked) {
      gameHealth.engineAsked()
    }
    events.forEach(([event, data]) => gameHealth.engineEvent({ event, data }))
    gameHealth.ready(game(statsId))
    return sent.pop()!['engine']
  }
  const files = (saved: boolean): [string, unknown] => ['engine-files', { saved }]
  expect(engineOf('running', [])).toBe('running')
  expect(engineOf('saved', [['engine-created'], files(true)])).toBe('saved')
  expect(engineOf('downloaded', [['engine-recycled'], files(false)])).toBe('downloaded')
  const retried: [string, unknown?][] = [['engine-created'], files(true)]
  expect(engineOf('retried', [['engine-created'], files(false), ...retried])).toBe('downloaded')
  expect(engineOf('untold', [['engine-created']])).toBeUndefined()
  expect(engineOf('guest', [], false)).toBeUndefined()
})

test('start outcomes separate a slow download from silence before or during a file', () => {
  for (const [state, expected] of [
    ['resumed', 'slow'],
    ['no-data', 'no-data'],
    ['interrupted', 'interrupted'],
  ]) {
    const game = { statsId: `download-${state}`, gameType: 'commander', size }
    gameHealth.launching(game)
    gameHealth.engineEvent({ event: 'asset-wait', data: { state: 'waiting' } })
    gameHealth.engineEvent({ event: 'asset-wait', data: { state } })
    if (state === 'resumed') {
      gameHealth.ready(game)
    } else {
      gameHealth.failed(game, 'catalog')
    }
    const message = sent.pop()
    expect(GameHealthInputSchema.safeParse({ ...message, page_release: 'abcdef1' }).success).toBe(
      true,
    )
    expect(message).toMatchObject({
      event: state === 'resumed' ? 'game.ready' : 'game.failed',
      download_wait: expected,
    })
  }
})
