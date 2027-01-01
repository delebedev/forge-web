import type { GateName } from '@contract/feature-gates'
import { featureGates, GateAnswers } from '@shared/release/feature-gates'
import { afterEach, beforeEach, expect, spyOn, test } from 'bun:test'
import { ActionType, ZoneType, type GREToClientMessage } from '@engine/generated/gre'
import { localStore } from '@shared/browser-storage'
import { LiveMatchMarkers } from './browser-match-marker'
import { fakeOrigin } from '../testing/live-match-origin'
import { availableActions, fullGameState } from '../testing/gre-test-frames'
import { FakeSource } from '../testing/fake-source'
import { offlineGreStore } from '../testing/offline-match'
import type { GreStartConfig } from './start'

type AnalyticsEvent = { name: string; data?: Record<string, string | number | boolean> }

function captureAnalytics(): { events: AnalyticsEvent[]; restore(): void } {
  const events: AnalyticsEvent[] = []
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      sessionStorage: { getItem: () => null },
      umami: {
        track: (name: string, data?: Record<string, string | number | boolean>) =>
          events.push({ name, data }),
        identify: () => undefined,
      },
    },
  })
  return {
    events,
    restore: () => {
      if (previousWindow) {
        Object.defineProperty(globalThis, 'window', previousWindow)
      } else {
        Reflect.deleteProperty(globalThis, 'window')
      }
    },
  }
}

let analytics: ReturnType<typeof captureAnalytics>
let store: ReturnType<typeof offlineGreStore>
let liveMatches: LiveMatchMarkers
let source: FakeSource

beforeEach(() => {
  analytics = captureAnalytics()
  liveMatches = new LiveMatchMarkers(fakeOrigin().page().marker)
  store = offlineGreStore({ liveMatches })
})

afterEach(() => {
  try {
    store.clearSession()
  } finally {
    analytics.restore()
  }
})

function connect(config: GreStartConfig = {}, canSend = true) {
  source = new FakeSource()
  source.canSend = canSend
  store.connectSource(source, {
    execution: 'browser',
    gameType: 'constructed',
    deckId: 'deck-1',
    attemptId: 'attempt-1',
    matchId: 'match-1',
    fetchCardMeta: async () => new Map(),
    ...config,
  })
  return (...messages: GREToClientMessage[]) => source.sink!.onBatch({ byteLength: 0, messages })
}

function playOffer(id: number) {
  return availableActions(id, id, [
    { actionType: ActionType.Pass },
    { actionType: ActionType.Play, instanceId: 100, grpId: 10 },
  ])
}

function hand(turnNumber: number) {
  return fullGameState(turnNumber, {
    turnInfo: { turnNumber },
    zones: [{ zoneId: 31, type: ZoneType.Hand, ownerSeatId: 1, objectInstanceIds: [100] }],
    gameObjects: [{ instanceId: 100, grpId: 10, ownerSeatId: 1, controllerSeatId: 1 }],
  })
}

async function playCard() {
  const previous = source.sent.length
  const play = store.legalActions.find(({ actionType }) => actionType === ActionType.Play)!
  await store.performLegalAction(play)
  expect(source.sent).toHaveLength(previous + 1)
}

test('only the first play counts, even when the player passed first', async () => {
  const given = new GateAnswers<GateName>(new Map([['match_copies_2', { on: true, sent: 'on' }]]))
  const gates = spyOn(featureGates, 'forGame').mockImplementation((game) =>
    game === 'stats-attempt-1' ? given : new GateAnswers(),
  )
  const receive = connect()
  receive(hand(1), playOffer(1))
  await store.passPriority()
  expect(analytics.events.some((e) => e.name === 'game-first-action')).toBe(false)
  receive(playOffer(2))
  await playCard()
  receive(playOffer(3))
  await playCard()
  const actions = analytics.events.filter((e) => e.name === 'game-first-action')
  expect(actions).toHaveLength(1)
  expect(actions[0]?.data).toMatchObject({
    actionType: ActionType.Play,
    gameType: 'constructed',
    format: 'constructed',
    match_id: 'stats-attempt-1',
    deck_id: 'deck-1',
    gate_match_copies_2: 'on',
  })
  gates.mockRestore()
})

function readyEvents() {
  return analytics.events.filter(
    ({ name, data }) => name === 'browser-lifecycle' && data?.['stage'] === 'board-ready',
  )
}

test('the first decision marks the board ready once for a player', () => {
  const receive = connect()
  expect(store.isBrowserBoardReady).toBe(false)
  receive(fullGameState(1, {}))
  expect(store.isBrowserBoardReady).toBe(false)
  expect(store.snapshot().boardReady).toBe(false)
  expect(readyEvents()).toHaveLength(0)
  const pass = availableActions(1, 1, [{ actionType: ActionType.Pass }])
  receive(fullGameState(1, {}), pass)
  receive(fullGameState(1, {}), pass)
  expect(store.isBrowserBoardReady).toBe(true)
  expect(store.snapshot().boardReady).toBe(true)
  expect(readyEvents()).toHaveLength(1)
})

test('match notes see new decisions and turns, not an ordinary frame on the same turn', () => {
  const receive = connect()
  let changes = 0
  const unwatch = store.watchMatchNote(() => (changes += 1))
  receive(hand(1), playOffer(1))
  expect(changes).toBe(1)
  receive(hand(1), playOffer(1))
  expect(changes).toBe(1)
  receive(playOffer(2))
  expect(changes).toBe(2)
  receive(hand(2), playOffer(3))
  expect(changes).toBe(3)
  unwatch()
})

test('a replacement choice can be the first playable prompt', () => {
  const receive = connect()
  receive(fullGameState(1, {}), {
    type: 39,
    gameStateId: 1,
    msgId: 2,
    selectReplacementReq: {
      replacements: [101, 102].map((objectInstance) => ({
        objectInstance,
        replacementEffectId: objectInstance + 1,
        uniqueAbilityId: objectInstance + 2,
        abilityGrpId: objectInstance + 3,
        affectedObject: 103,
      })),
    },
  })
  expect(store.snapshot().prompt?.kind).toBe('replacement')
  expect(store.snapshot().boardReady).toBe(true)
})

test('a spectator needs only the first game state to see a ready board', () => {
  const receive = connect({}, false)
  receive(fullGameState(1, {}))
  expect(store.isBrowserBoardReady).toBe(true)
})

test('board readiness identifies an automatic restart', () => {
  const receive = connect({ autoRetry: true })
  expect(store.isBrowserBoardReady).toBe(false)
  receive(fullGameState(1, {}), availableActions(1, 1, [{ actionType: ActionType.Pass }]))
  expect(readyEvents().map((event) => event.data?.['auto_retry'])).toEqual([1])
})

test('a game reports turn 10 once, with its attempt and nothing else', () => {
  localStore.removeItem('forge-turn-ten')
  const receive = connect({ gameType: 'commander' })
  for (const turnNumber of [1, 5, 9, 10, 10, 11, 20]) {
    receive(fullGameState(turnNumber, { turnInfo: { turnNumber } }))
  }
  expect(analytics.events.filter(({ name }) => name.startsWith('turn-'))).toEqual([
    { name: 'turn-10', data: { attempt_id: 'attempt-1' } },
  ])
})

test('puzzle turns and plays stay out of player engagement events', async () => {
  const receive = connect({ gameType: 'puzzle' })
  localStore.removeItem('forge-turn-ten')
  for (const turn of [1, 10]) {
    receive(hand(turn), playOffer(turn))
    await playCard()
  }
  expect(
    analytics.events.filter(({ name }) => name === 'game-first-action' || name === 'turn-10'),
  ).toEqual([])
})

const draw = (id: number) =>
  fullGameState(id, {
    gameInfo: { stage: 3, results: [{ scope: 2, result: 2, reason: 1 }] },
  })

test('repeated game-over frames report one draw', () => {
  const receive = connect()
  receive(draw(1))
  receive(draw(2))
  const results = analytics.events.filter((e) => e.name === 'game-complete')
  expect(results).toHaveLength(1)
  expect(results[0]?.data).toMatchObject({
    mode: 'play',
    gameType: 'constructed',
    result: 'draw',
    puzzle: false,
  })
})

test('completion counts AI timeouts during startup and play for this match only', () => {
  liveMatches.set({ attemptId: 'attempt-1', matchId: 'match-1', gameType: 'constructed' })
  store.recordAiTimeout('earlier-match')
  store.recordAiTimeout('match-1')
  expect(store.aiTimeoutsIn('earlier-match')).toBe(0)
  const receive = connect()
  store.recordAiTimeout('match-1')
  receive(draw(1))
  const results = analytics.events.filter((e) => e.name === 'game-complete')
  expect(results).toHaveLength(1)
  expect(results[0]?.data).toMatchObject({ ai_timeouts: 2, hidden: false, hidden_ms: 0 })
  expect(liveMatches.read()).toEqual([])
})

test('private seats see their hand before their decision without reporting a browser start', () => {
  const receive = connect({ privateMatch: true })
  receive(fullGameState(1, { turnInfo: { turnNumber: 0 } }))
  expect(store.snapshot().boardReady).toBe(false)
  receive(hand(0))
  expect(store.snapshot().boardReady).toBe(true)
  expect(readyEvents()).toHaveLength(0)
  store.clearSession()
  expect(store.snapshot().boardReady).toBe(false)
})

test('a private seat rejoining a later turn needs neither a hand nor a prompt', () => {
  const receive = connect({ privateMatch: true })
  receive(fullGameState(20, { turnInfo: { turnNumber: 4 } }))
  expect(store.snapshot()).toMatchObject({ boardReady: true, hand: [], prompt: null })
  expect(readyEvents()).toHaveLength(0)
})
