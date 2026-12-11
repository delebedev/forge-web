import { expect, it } from 'bun:test'
import { GameAnalytics } from './gre-game-analytics'
import { LiveMatchMarkers } from './browser-match-marker'
import { fakeOrigin } from '../testing/live-match-origin'
import type { GreStartConfig } from './start'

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

  // A response, frames while the engine works, then the next decision 12 s after the response.
  clock.now = 2_000
  analytics.framesSent()
  Object.assign(board, { permanents: 40, tokens: 30, ownPermanents: 38, ownTokens: 30 })
  clock.now = 5_000
  analytics.framesFolded([], false)
  Object.assign(board, { permanents: 10, tokens: 35, ownPermanents: 8, ownTokens: 1 })
  clock.now = 14_000
  analytics.framesFolded([], true)
  // A decision with no response in between is not another wait.
  clock.now = 30_000
  analytics.framesFolded([], true)
  clock.now = 31_000
  analytics.framesSent()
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

  analytics.sessionBegun()
  expect(analytics.boardWeight).toBeUndefined()
})
