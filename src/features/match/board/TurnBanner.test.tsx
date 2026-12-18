import { expect, test } from 'bun:test'
import { turnAnnouncement } from './TurnBanner'

test('a turn is announced only when the turn number goes up from one already seen', () => {
  expect(turnAnnouncement(5, 6, true)).toEqual({ turn: 6, yours: true })
  expect(turnAnnouncement(6, 7, false)).toEqual({ turn: 7, yours: false })
  // First paint, a resync to the same turn, a stale lower turn and the pre-game turn announce nothing.
  expect(turnAnnouncement(null, 6, true)).toBeNull()
  expect(turnAnnouncement(6, 6, true)).toBeNull()
  expect(turnAnnouncement(7, 6, true)).toBeNull()
  expect(turnAnnouncement(null, 0, true)).toBeNull()
})
