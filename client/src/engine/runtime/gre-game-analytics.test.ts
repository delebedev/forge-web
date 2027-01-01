import { expect, it, jest, spyOn } from 'bun:test'
import { ActionType, GREMessageType, type GREToClientMessage } from '@engine/generated/gre'
import {
  previousConstructedOpponent,
  rememberConstructedOpponent,
} from '@shared/cards/previous-constructed-opponent'
import { featureGates, GateAnswers } from '@shared/release/feature-gates'
import type { GateName } from '@contract/feature-gates'
import * as analyticsEvents from '@shared/observability/analytics'
import { gameHealth } from './game-health'
import { GameAnalytics } from './gre-game-analytics'
import { countCopiesOver } from './match-copies'
import { LiveMatchMarkers } from './browser-match-marker'
import { fakeOrigin } from '../testing/live-match-origin'
import { attemptVisibility } from './page-visibility'
import type { GreStartConfig } from './start'

it('only an actual new solo Constructed game with a ready-made opponent updates the prior pick', () => {
  const analytics = new GameAnalytics(new LiveMatchMarkers(fakeOrigin().page().marker))
  const start = (opponentPreconId?: string, continued = false, privateMatch = false) => {
    analytics.sessionBegun(continued)
    analytics.gameStarted(
      { gameType: 'constructed', opponentPreconId, privateMatch },
      'match',
      continued,
    )
  }
  try {
    start('precon:Green Stompy')
    expect(previousConstructedOpponent()).toBe('precon:Green Stompy')
    start('precon:Blue Tempo', true)
    start('precon:Black Sacrifice', false, true)
    start()
    expect(previousConstructedOpponent()).toBe('precon:Green Stompy')
    start('precon:White Lifegain')
    expect(previousConstructedOpponent()).toBe('precon:White Lifegain')
  } finally {
    rememberConstructedOpponent(undefined)
  }
})

it('a page exit reads an unanswered response and the time since the last one', () => {
  const clock = { now: 0 }
  const analytics = new GameAnalytics(
    new LiveMatchMarkers(fakeOrigin().page().marker),
    () => clock.now,
  )
  analytics.sessionBegun()
  analytics.gameStarted(
    { gameType: 'constructed', attemptId: 'attempt-1' } as GreStartConfig,
    'browser-1',
  )
  // Sends before the board is ready, such as the connect, are not the player's.
  clock.now = 500
  analytics.framesSent()
  clock.now = 1_000
  analytics.framesFolded([], true)
  clock.now = 3_400
  expect(analytics.exitActivity()).toEqual({ awaitingEngine: false, idleMs: 2_000 })

  clock.now = 5_000
  analytics.framesSent()
  clock.now = 9_000
  expect(analytics.exitActivity()).toEqual({ awaitingEngine: true, idleMs: 4_000 })

  clock.now = 9_100
  analytics.framesFolded([], false)
  clock.now = 5_000 + 2 * 60 * 60 * 1000
  expect(analytics.exitActivity()).toEqual({ awaitingEngine: false, idleMs: 60 * 60 * 1000 })
})

it('board weight keeps each count at its peak and times the waits for a decision', () => {
  const clock = { now: 0 }
  const board = { permanents: 3, tokens: 0, ownPermanents: 2, ownTokens: 0 }
  const analytics = new GameAnalytics(
    new LiveMatchMarkers(fakeOrigin().page().marker),
    () => clock.now,
    () => board,
  )
  analytics.sessionBegun()
  analytics.gameStarted(
    { gameType: 'constructed', attemptId: 'attempt-1' } as GreStartConfig,
    'browser-1',
  )
  analytics.framesFolded([], false)
  expect(analytics.boardWeight).toBeUndefined()

  clock.now = 1_000
  analytics.framesFolded([], true)
  expect(analytics.boardWeight).toEqual({
    peakPermanents: 3,
    peakTokens: 0,
    peakOwnPermanents: 2,
    peakOwnTokens: 0,
    maxWaitMs: 0,
    slowWaits: 0,
  })

  // A response, frames while the engine works, a settings change that is no response, then the
  // next decision 12 s after the response.
  clock.now = 2_000
  analytics.responseSent()
  analytics.framesSent()
  Object.assign(board, { permanents: 40, tokens: 30, ownPermanents: 38, ownTokens: 30 })
  clock.now = 5_000
  analytics.framesFolded([], false)
  Object.assign(board, { permanents: 10, tokens: 35, ownPermanents: 8, ownTokens: 1 })
  clock.now = 9_000
  analytics.framesSent()
  clock.now = 14_000
  analytics.framesFolded([], true)
  // A decision with no response in between is not another wait.
  clock.now = 30_000
  analytics.framesFolded([], true)
  clock.now = 31_000
  analytics.responseSent()
  clock.now = 33_000
  analytics.framesFolded([], true)

  expect(analytics.boardWeight).toEqual({
    peakPermanents: 40,
    peakTokens: 35,
    peakOwnPermanents: 38,
    peakOwnTokens: 30,
    maxWaitMs: 12_000,
    slowWaits: 1,
  })

  analytics.sessionCleared()
  expect(analytics.boardWeight).toBeUndefined()
})

it('the game end weighs the final board and closes the wait for it', () => {
  const complete = spyOn(analyticsEvents, 'trackGameComplete').mockImplementation(() => {})
  try {
    const clock = { now: 0 }
    const board = { permanents: 3, tokens: 0, ownPermanents: 2, ownTokens: 0 }
    const analytics = new GameAnalytics(
      new LiveMatchMarkers(fakeOrigin().page().marker),
      () => clock.now,
      () => board,
    )
    analytics.sessionBegun()
    analytics.gameStarted(
      { gameType: 'constructed', attemptId: 'attempt-1' } as GreStartConfig,
      'browser-1',
    )
    clock.now = 1_000
    analytics.framesFolded([], true)
    clock.now = 2_000
    analytics.responseSent()
    Object.assign(board, { permanents: 90, tokens: 80, ownPermanents: 85, ownTokens: 80 })
    clock.now = 17_000
    analytics.gameEnded(null, 3)

    expect(complete.mock.calls[0]?.[0].board).toEqual({
      peakPermanents: 90,
      peakTokens: 80,
      peakOwnPermanents: 85,
      peakOwnTokens: 80,
      maxWaitMs: 15_000,
      slowWaits: 1,
    })
  } finally {
    complete.mockRestore()
  }
})

it('solo deck matches carry their format and table size from start through first action and finish', () => {
  const start = spyOn(analyticsEvents, 'trackGameStart').mockImplementation(() => {})
  const action = spyOn(analyticsEvents, 'trackGameFirstAction').mockImplementation(() => {})
  const finish = spyOn(analyticsEvents, 'trackGameComplete').mockImplementation(() => {})
  try {
    const analytics = new GameAnalytics(new LiveMatchMarkers(fakeOrigin().page().marker))
    const four = { additionalAiDecks: ['third deck', 'fourth deck'] }
    for (const { format, config } of [
      { format: 'commander', config: { additionalAiDecks: undefined } },
      { format: 'commander', config: four },
      { format: 'commander-2hg', config: { ...four, twoHeadedGiant: true } },
      { format: 'commander-archenemy', config: { ...four, archenemy: true } },
    ]) {
      const { additionalAiDecks } = config
      const tableSize = 2 + (additionalAiDecks?.length ?? 0)
      analytics.sessionBegun()
      analytics.gameStarted({ gameType: 'commander', ...config }, 'match')
      analytics.actionSent(1)
      analytics.gameEnded(null, 3)
      for (const event of [start, action, finish]) {
        expect(event.mock.lastCall?.[0]).toMatchObject({ gameType: 'commander', format, tableSize })
      }
    }
  } finally {
    start.mockRestore()
    action.mockRestore()
    finish.mockRestore()
  }
})

it('a game carried on after a crash keeps its start, first action and turns', () => {
  const events = [
    spyOn(analyticsEvents, 'trackGameStart'),
    spyOn(analyticsEvents, 'trackGameFirstAction'),
    spyOn(analyticsEvents, 'trackTurnTen'),
  ]
  const complete = spyOn(analyticsEvents, 'trackGameComplete')
  const clock = spyOn(Date, 'now').mockReturnValue(1_000_000)
  try {
    const analytics = new GameAnalytics(new LiveMatchMarkers(fakeOrigin().page().marker))
    const play = (attemptId: string, continued: boolean) => {
      analytics.sessionBegun(continued)
      const config = { gameType: 'constructed', attemptId } as GreStartConfig
      analytics.gameStarted(config, 'match', continued)
      analytics.turnReached(10)
      analytics.actionSent(ActionType.Cast)
    }
    play('crashed', false)
    clock.mockReturnValue(1_060_000)
    play('rebuilt', true)
    for (const event of events) {
      expect(event).toHaveBeenCalledTimes(1)
    }
    clock.mockReturnValue(1_090_000)
    analytics.gameEnded(null, 6)
    expect(complete.mock.calls[0]![0]).toMatchObject({ attemptId: 'rebuilt', durationSec: 90 })
  } finally {
    for (const spy of [...events, complete, clock]) {
      spy.mockRestore()
    }
  }
})

it('a wait of 30 seconds is told once while it lasts, and the end counts every long wait', () => {
  jest.useFakeTimers()
  const sent: Record<string, unknown>[] = []
  const send = spyOn(gameHealth, 'send').mockImplementation(
    (message) => void sent.push({ ...message }),
  )
  const visibility = spyOn(attemptVisibility, 'snapshot')
  const slow = () => sent.filter(({ event }) => event === 'game.slow')
  try {
    const clock = { now: 1_000 }
    const board = { permanents: 3, tokens: 0, ownPermanents: 2, ownTokens: 0 }
    const analytics = new GameAnalytics(
      new LiveMatchMarkers(fakeOrigin().page().marker),
      () => clock.now,
      () => board,
    )
    const pass = (ms: number) => {
      clock.now += ms
      jest.advanceTimersByTime(ms)
    }
    const play = (id: string) => {
      analytics.sessionBegun()
      analytics.gameStarted({ gameType: 'constructed', attemptId: id } as GreStartConfig, id)
      analytics.framesFolded([], true)
      analytics.turnReached(4)
      pass(1_000)
    }
    const wait = (ms: number) => {
      analytics.responseSent()
      pass(ms)
      analytics.framesFolded([], true)
      pass(1_000)
    }
    visibility.mockReturnValue({ hidden: false, hiddenMs: 0 })
    play('slow-1')
    wait(12_000)
    // The player's own thinking is no wait, whatever they are asked.
    pass(60_000)
    const nameACard = [{ type: GREMessageType.StringInputReq } as GREToClientMessage]
    analytics.responseSent()
    pass(15_000)
    analytics.framesFolded(nameACard, false)
    pass(60_000)
    expect(slow()).toEqual([])
    wait(1_000)

    analytics.responseSent()
    pass(30_000)
    const told = { turn: 4, hidden: false, match_id: 'slow-1' }
    expect(slow()).toEqual([expect.objectContaining(told)])
    pass(5_000)
    analytics.framesFolded([], true)
    pass(1_000)
    wait(70_000)
    expect(slow()).toHaveLength(1)
    analytics.gameEnded(null, 9)
    expect(sent.at(-1)).toMatchObject({ event: 'game.ended', max_wait_ms: 70_000 })
    expect(sent.at(-1)).toMatchObject({ waits_10s: 4, waits_30s: 2, waits_60s: 1 })

    // A game resumed on the same page has been told, and another one was in the background.
    play('slow-2')
    analytics.responseSent()
    visibility.mockReturnValue({ hidden: false, hiddenMs: 9_000 })
    pass(30_000)
    expect(slow()[1]).toMatchObject({ hidden: true, match_id: 'slow-2' })
    play('slow-2')
    wait(40_000)
    expect(slow()).toHaveLength(2)
  } finally {
    send.mockRestore()
    visibility.mockRestore()
    jest.useRealTimers()
  }
})

it('each player at a table counts their own game once, and a guest who rejoins starts no other', () => {
  const events = [
    spyOn(analyticsEvents, 'trackGameStart'),
    spyOn(analyticsEvents, 'trackGameFirstAction'),
    spyOn(analyticsEvents, 'trackGameComplete'),
  ] as const
  const clock = spyOn(Date, 'now').mockReturnValue(1_000_000)
  const on = new GateAnswers<GateName>(new Map([['match_copies_3', { on: true, sent: 'on' }]]))
  const gate = spyOn(featureGates, 'forGame').mockImplementation((id) =>
    id === 'stats-page-2' ? on : new GateAnswers(),
  )
  try {
    const analytics = new GameAnalytics(new LiveMatchMarkers(fakeOrigin().page().marker))
    const join = (config: Partial<GreStartConfig>) => {
      analytics.sessionBegun()
      analytics.gameStarted(
        { gameType: 'commander', privateMatch: true, attemptId: 'page-1', ...config },
        'browser-shared',
      )
      analytics.actionSent(ActionType.Pass)
      analytics.actionSent(ActionType.Cast)
    }
    join({ tableRole: 'guest' })
    clock.mockReturnValue(1_060_000)
    join({ tableRole: 'guest' })
    analytics.foundOut(7)
    analytics.gameEnded(null, 9)
    for (const event of events) {
      expect(event).toHaveBeenCalledTimes(1)
      const sent = event.mock.calls[0]![0]
      expect(sent).toMatchObject({ tableRole: 'guest', statsId: 'stats-page-1' })
      expect(sent.tableSize).toBeUndefined()
      expect(JSON.stringify(sent)).not.toContain('browser-shared')
    }
    expect(events[2].mock.calls[0]![0]).toMatchObject({ result: 'loss', durationSec: 60, turn: 7 })

    join({ tableRole: 'host', attemptId: 'page-2', additionalAiDecks: ['a', 'b'] })
    expect(events[0].mock.calls[1]![0]).toMatchObject({ tableRole: 'host', tableSize: 4 })
    expect(events[1].mock.calls[0]![0].gate).toEqual({})
    expect(events[1].mock.calls[1]![0].gate).toEqual({ gate_match_copies_3: 'on' })
    expect(events[2].mock.calls[0]![0].copies).toEqual({})

    // Only the host's page copies the engine, so only its game says how that went.
    countCopiesOver('stats-page-2')
    analytics.gameEnded(null, 12)
    expect(events[2].mock.calls[1]![0].copies).toMatchObject({ copies: 0, copies_ended: 'earlier' })

    // A linked position, and a guest's game that began before this page loaded.
    join({ attemptId: 'page-3' })
    analytics.gameEnded(null, 1)
    expect(events.map((event) => event.mock.calls.length)).toEqual([2, 2, 2])
  } finally {
    for (const spy of [...events, clock, gate]) {
      spy.mockRestore()
    }
  }
})

it('turn 10 counts once per game and names the attempt its game-start named', () => {
  const start = spyOn(analyticsEvents, 'trackGameStart')
  const ten = spyOn(analyticsEvents, 'trackTurnTen')
  const page = () => new GameAnalytics(new LiveMatchMarkers(fakeOrigin().page().marker))
  const join = (analytics: GameAnalytics, config: GreStartConfig, continued = false) => {
    analytics.sessionBegun(continued)
    analytics.gameStarted({ gameType: 'commander', ...config }, 'browser-1', continued)
  }
  try {
    const analytics = page()
    join(analytics, { attemptId: 'ten-1' })
    // The engine died in turn 9 and the game went on.
    join(analytics, { attemptId: 'ten-2', replayAttemptId: 'ten-1' }, true)
    analytics.turnReached(10)
    // Then the page was reloaded in turn 10.
    const reloaded = page()
    join(reloaded, { attemptId: 'ten-3', replayAttemptId: 'ten-1' })
    reloaded.turnReached(10)
    expect(ten.mock.calls).toEqual([['ten-1']])

    const table = page()
    join(table, { attemptId: 'ten-4', privateMatch: true, tableRole: 'guest' })
    table.turnReached(10)
    expect(ten.mock.calls.at(-1)).toEqual(['ten-4'])
    expect(start.mock.calls.at(-1)![0]).toMatchObject({ attemptId: 'ten-4', tableRole: 'guest' })

    // Out before turn 10 while the others play on, and a linked position.
    join(table, { attemptId: 'ten-5', privateMatch: true, tableRole: 'guest' })
    table.foundOut(8)
    table.turnReached(10)
    join(table, { attemptId: 'ten-6', privateMatch: true })
    table.turnReached(10)
    expect(ten).toHaveBeenCalledTimes(2)
  } finally {
    start.mockRestore()
    ten.mockRestore()
  }
})
