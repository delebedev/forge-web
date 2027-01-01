import { afterEach, beforeEach, expect, spyOn, test } from 'bun:test'
import { ActionType, ZoneType, type GREToClientMessage } from '@engine/generated/gre'
import * as router from '@shared/router'
import {
  statsId,
  track,
  trackBrowserLifecycle,
  trackGameRecovery,
  trackGameResume,
  type BrowserAnalyticsContext,
} from '@shared/observability/analytics'
import { FakeSource } from '../testing/fake-source'
import { availableActions, fullGameState } from '../testing/gre-test-frames'
import { fakeOrigin } from '../testing/live-match-origin'
import { offlineGreStore } from '../testing/offline-match'
import { LiveMatchMarkers } from './browser-match-marker'
import { parseGreMatchConfig } from './gre-match'
import { GreSessionStore } from './gre-session'
import type { GreStore } from './gre-store'
import { attemptVisibility } from './page-visibility'
import type { GreStartConfig } from './start'

const SEED = 1_234_567_891
let events: { name: string; data: Record<string, unknown> }[]
let store: GreStore
let session: GreSessionStore
let hide: () => void
let restore: () => void

beforeEach(() => {
  events = []
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      sessionStorage: { getItem: () => null },
      umami: {
        track: (name: string, data: Record<string, unknown>) => events.push({ name, data }),
        identify: () => undefined,
      },
    },
  })
  const hiddenListeners: (() => void)[] = []
  hide = () => hiddenListeners.forEach((listener) => listener())
  const spies = [
    spyOn(router, 'reactNavigate').mockImplementation(() => {}),
    spyOn(attemptVisibility, 'onHidden').mockImplementation((listener) => {
      hiddenListeners.push(listener)
      return () => hiddenListeners.splice(hiddenListeners.indexOf(listener), 1)
    }),
  ]
  const markers = new LiveMatchMarkers(fakeOrigin().page().marker)
  store = offlineGreStore({ liveMatches: markers })
  session = new GreSessionStore(null, undefined, {
    store,
    markers,
    saved: null,
    reportFailure: () => {},
    release: { reloadBeforeStart: () => false, reload: () => true },
  })
  restore = () => {
    session.clear()
    spies.forEach((spy) => spy.mockRestore())
    if (previousWindow) {
      Object.defineProperty(globalThis, 'window', previousWindow)
    } else {
      Reflect.deleteProperty(globalThis, 'window')
    }
  }
})

afterEach(() => restore())

function start(match: GreStartConfig = {}): GreStartConfig {
  const decks = { seat1Deck: '60 Forest', seat2Deck: '60 Mountain' }
  session.startBrowser({ gameType: 'constructed', ...decks, seed: SEED, ...match }, false)
  return session.config!
}

/** Connects the match's messages; its board is ready once `receive` gets a turn. */
function play(config: GreStartConfig) {
  const source = new FakeSource()
  source.canSend = true
  store.connectSource(source, {
    ...config,
    matchId: config.matchId!,
    fetchCardMeta: async () => new Map(),
  })
  ;(session as unknown as { browserPhase: string }).browserPhase = 'active'
  const receive = (...messages: GREToClientMessage[]) =>
    source.sink!.onBatch({ byteLength: 0, messages })
  return {
    receive,
    turn: (turnNumber: number) =>
      receive(
        fullGameState(turnNumber, {
          turnInfo: { turnNumber },
          zones: [{ zoneId: 31, type: ZoneType.Hand, ownerSeatId: 1, objectInstanceIds: [100] }],
          gameObjects: [{ instanceId: 100, grpId: 10, ownerSeatId: 1, controllerSeatId: 1 }],
        }),
        availableActions(turnNumber, turnNumber, [
          { actionType: ActionType.Pass },
          { actionType: ActionType.Play, instanceId: 100, grpId: 10 },
        ]),
      ),
  }
}

const labels = () => events.map(({ name, data }) => String(data['stage'] ?? name))

test.each([
  { gameType: 'constructed', format: 'constructed', match: {} },
  {
    gameType: 'commander',
    format: 'commander-2hg',
    match: {
      gameType: 'commander',
      twoHeadedGiant: true,
      additionalAiDecks: ['60 Swamp', '60 Island'],
    } satisfies GreStartConfig,
  },
])(
  '$format events keep their format and statistics ID across a reload',
  async ({ gameType, format, match: startConfig }) => {
    const config = start(startConfig)
    const match = play(config)
    match.turn(1)
    await store.performLegalAction(
      store.legalActions.find(({ actionType }) => actionType === ActionType.Play)!,
    )
    match.turn(10)
    hide()

    // A reload replays the saved match under a new attempt.
    const reloaded: GreStartConfig = {
      ...parseGreMatchConfig(JSON.stringify(config))!,
      attemptId: crypto.randomUUID(),
      replayAttemptId: config.attemptId,
    }
    session.config = reloaded
    const resumed = play(reloaded)
    resumed.turn(11)
    resumed.receive(
      fullGameState(12, { gameInfo: { stage: 3, results: [{ scope: 2, result: 2, reason: 1 }] } }),
    )
    await session.leave()

    expect(labels()).toEqual(
      expect.arrayContaining([
        'attempt',
        'game-start',
        'board-ready',
        'game-first-action',
        'turn-10',
        'page-exit',
        'game-complete',
        'left',
      ]),
    )
    // Turn 10 carries its attempt only, which `game-start` ties to the game.
    const ten = events.filter(({ name }) => name === 'turn-10')
    expect(ten.map(({ data }) => data)).toEqual([{ attempt_id: config.attemptId }])
    for (const { data } of events.filter((event) => !ten.includes(event))) {
      expect(data).toMatchObject({ gameType, format, match_id: `stats-${config.attemptId}` })
    }
    const sent = JSON.stringify(events)
    expect(sent).not.toContain(config.matchId!)
    expect(sent).not.toContain(config.matchId!.slice('browser-'.length))
    expect(sent).not.toContain(String(SEED))
  },
)

test('of two games in a visit only the failed one is named', async () => {
  const finished = start()
  play(finished).turn(1)
  await session.leave()
  const failed = start()
  session.rejectUnsupportedBrowser()

  expect(failed.matchId).not.toBe(finished.matchId)
  expect(JSON.stringify(events)).not.toContain(finished.matchId!)
  expect(
    events
      .filter(({ data }) => JSON.stringify(data).includes(failed.matchId!))
      .map(({ data }) => data),
  ).toEqual([expect.objectContaining({ stage: 'failed', stored_match_id: failed.matchId })])
})

const context: BrowserAnalyticsContext = {
  execution: 'browser',
  attemptId: 'attempt-2',
  matchId: 'browser-1',
  statsId: statsId({ attemptId: 'attempt-2', replayAttemptId: 'attempt-1' }),
  gameType: 'constructed',
}
const engine = (idleMs: number) => ({ waitingOn: 'engine' as const, idleMs })

const reports: [string, () => void][] = [
  ['a failure', () => trackBrowserLifecycle('failed', context)],
  ['an automatic restart', () => trackBrowserLifecycle('auto-retry', context)],
  ['a failed resume', () => trackGameResume('failed', context, { via: 'reload' })],
  ['a failed save', () => trackGameResume('save-failed', context, { via: 'reload' })],
  ['a failed recovery', () => trackGameRecovery('failed', context)],
  ['leaving a stuck engine', () => trackBrowserLifecycle('left', context, engine(30_000))],
  [
    'closing the page on a stuck engine',
    () => trackBrowserLifecycle('page-exit', context, { via: 'pagehide', ...engine(30_000) }),
  ],
]
for (const [name, send] of reports) {
  test(`${name} names the stored game`, () => {
    send()
    expect(events.map(({ data }) => [data['match_id'], data['stored_match_id']])).toEqual([
      ['stats-attempt-1', 'browser-1'],
    ])
  })
}

const statistics: [string, () => void][] = [
  ['leaving after 29 seconds', () => trackBrowserLifecycle('left', context, engine(29_000))],
  [
    'leaving on the own turn',
    () => trackBrowserLifecycle('left', context, { waitingOn: 'player', idleMs: 60_000 }),
  ],
  [
    'hiding the page',
    () => trackBrowserLifecycle('page-exit', context, { via: 'hidden', ...engine(60_000) }),
  ],
  ['a lost match', () => trackBrowserLifecycle('lost', context)],
  ['a cancelled start', () => trackBrowserLifecycle('cancelled', context)],
  ['a long wait', () => trackBrowserLifecycle('busy-wait', context, engine(60_000))],
  ['a resume', () => trackGameResume('resumed', context, { via: 'reload' })],
  ['a recovery', () => trackGameRecovery('succeeded', context)],
]
for (const [name, send] of statistics) {
  test(`${name} does not name the stored game`, () => {
    send()
    expect(events).toHaveLength(1)
    expect(events[0]!.data['match_id']).toBe('stats-attempt-1')
    expect(JSON.stringify(events)).not.toContain('browser-1')
  })
}

test('a pasted deck is sent without the hash of its cards', () => {
  track('deck-deleted', { deck_id: 'pasted:0123456789abcdef' })
  track('deck-deleted', { deck_id: 'deck-1' })
  expect(events.map(({ data }) => data['deck_id'])).toEqual(['pasted', 'deck-1'])
})
