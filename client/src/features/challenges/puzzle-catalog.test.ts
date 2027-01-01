import { expect, test } from 'bun:test'
import { catalogDayAt } from './puzzle-catalog'

test('a late daily reply uses its server day at the moment of the win, not the browser clock', () => {
  const feed = {
    date: '2027-01-03',
    asOf: '2027-01-03T00:00:01.000Z',
    dailyId: 'authored',
    puzzles: [],
    receivedAt: 8_000,
  }
  expect(catalogDayAt(feed, 7_500)).toBe('2027-01-03')
  expect(catalogDayAt(feed, 6_500)).toBe('2027-01-02')
})
