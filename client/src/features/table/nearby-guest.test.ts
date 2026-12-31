import { expect, spyOn, test } from 'bun:test'
import * as health from '@engine/runtime/nearby-health'
import { gameHealth } from '@engine/runtime/game-health'
import { GameAnalytics } from '@engine/runtime/gre-game-analytics'
import { ActionType } from '@engine/generated/gre'
import { LiveMatchMarkers } from '@engine/runtime/browser-match-marker'
import { fakeOrigin } from '@engine/testing/live-match-origin'
import { TableHealth } from './table-health'
import { NearbyGuest } from './nearby-guest'

test('a guest drops once and reaches the board over a new route before acting again', () => {
  const reports = spyOn(health, 'reportNearby').mockImplementation(() => {})
  const previous = gameHealth.table
  try {
    const guest = new NearbyGuest()
    const table = new TableHealth()
    table.play = guest.play
    const analytics = new GameAnalytics(new LiveMatchMarkers(fakeOrigin().page().marker))
    function deal() {
      guest.deal()
      analytics.sessionBegun()
      analytics.gameStarted({ privateMatch: true, attemptId: table.attemptId }, 'browser-table')
      analytics.framesFolded([], false, true)
      analytics.framesFolded([], false, true)
      analytics.actionSent(ActionType.Pass)
      expect(reports.mock.calls.at(-1)?.[0]).toMatchObject({ result: 'board' })
      analytics.actionSent(ActionType.Cast)
      analytics.actionSent(ActionType.Cast)
    }
    guest.open(false)
    guest.seated(false, false)
    guest.changed(true)
    table.open(1, 'constructed', false)
    deal()
    guest.lost()
    guest.lost()
    guest.seated(false, true)
    guest.seated(false, true)
    deal()
    table.open(2, 'constructed', false)
    deal()
    const play = (route: 'direct' | 'forwarded', resumed: boolean) =>
      (['board', 'action'] as const).map((result) => ({
        event: 'nearby.play' as const,
        route,
        resumed,
        result,
      }))
    expect(reports.mock.calls.map(([outcome]) => outcome)).toEqual([
      { event: 'nearby.seat', purpose: 'join', result: 'seated', route: 'forwarded' },
      ...play('direct', false),
      { event: 'nearby.drop', route: 'direct' },
      {
        event: 'nearby.seat',
        purpose: 'reconnect',
        result: 'seated',
        previous: 'direct',
        route: 'forwarded',
      },
      ...play('forwarded', true),
      ...play('forwarded', false),
    ])
  } finally {
    reports.mockRestore()
    gameHealth.table = previous
  }
})
