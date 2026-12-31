import { expect, test } from 'bun:test'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PlayerCounts } from './player-counts.ts'

const file = () => join(mkdtempSync(join(tmpdir(), 'forge-web-counts-')), 'player-counts.db')

test('people count once an hour and once a day, also over a restart and beside an older server', () => {
  let now = Date.parse('2026-12-31T22:10:00Z')
  const path = file()
  const old = new PlayerCounts(path, () => now)
  old.seen('account', 'browser-1')
  old.seen(null, 'browser-2')
  old.seen(null, undefined)
  const next = new PlayerCounts(path, () => now)
  next.seen('account', 'browser-3')
  expect(next.counts()).toEqual({
    hour: { registered: 1, guest: 1 },
    day: { registered: 1, guest: 1 },
    lastHour: { registered: 0, guest: 0 },
  })
  old.close()

  now = Date.parse('2026-12-31T23:59:00Z')
  next.seen(null, 'browser-2')
  next.seen(null, 'browser-4')
  // Those who came after the hour's and the day's last line are in the totals of the next one.
  now = Date.parse('2027-01-01T00:02:00Z')
  next.seen('account', undefined)
  expect(next.counts()).toEqual({
    hour: { registered: 1, guest: 0 },
    day: { registered: 1, guest: 0 },
    lastHour: { registered: 0, guest: 2 },
    lastDay: { registered: 1, guest: 2 },
  })

  now = Date.parse('2027-01-01T01:02:00Z')
  expect(next.counts()).not.toHaveProperty('lastDay')
  // The ids of the day before are gone.
  now = Date.parse('2026-12-31T23:59:00Z')
  expect(next.counts().day).toEqual({ registered: 0, guest: 0 })
  next.close()
})

test('an unreadable file does not stop the server', () => {
  const path = file()
  writeFileSync(path, 'not a database, but long enough to be taken for a broken one'.repeat(20))
  const players = new PlayerCounts(path)
  players.seen(null, 'browser-1')
  expect(players.counts().day.guest).toBe(1)
})
