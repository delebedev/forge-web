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
