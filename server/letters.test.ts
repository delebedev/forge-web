import { expect, test } from 'bun:test'
import { Database } from 'bun:sqlite'
import { LetterStore } from './letters.ts'
import { migrate } from './platform/db.ts'

test('letters sent within one second stay in the order they were sent', () => {
  const db = new Database(':memory:')
  migrate(db)
  db.run(
    "INSERT INTO web_players (player_id, email, created_at) VALUES ('p1', 'p1@example.com', '2026-01-01T00:00:00Z')",
  )
  const letters = new LetterStore(db)
  const letter = { recipient: { playerId: 'p1' }, title: 'Title', body: 'Body', flavor: 'Flavor' }
  // A whole second is stored without a fraction, which sorts after the same second with one.
  letters.send('first', letter, Date.parse('2026-01-02T12:00:00.000Z'))
  letters.send('second', letter, Date.parse('2026-01-02T12:00:00.500Z'))
  expect(letters.waiting({ playerId: 'p1', deviceId: null }).map((l) => l.id)).toEqual([
    'first',
    'second',
  ])
})

test('the server decides when a letter has expired, and an operator can tell', () => {
  const db = new Database(':memory:')
  migrate(db)
  const letters = new LetterStore(db)
  const deviceId = crypto.randomUUID()
  const reader = { playerId: null, deviceId }
  const letter = { recipient: { deviceId }, title: 'Title', body: 'Body', flavor: 'Flavor' }
  const sent = Date.parse('2026-01-01T00:00:00Z')
  const expiresAt = '2026-01-02T00:00:00Z'
  const expiry = Date.parse(expiresAt)
  const waiting = (now: number) => letters.waiting(reader, now).map(({ id }) => id)
  letters.send('opened', { ...letter, expiresAt }, sent)
  letters.send('missed', { ...letter, expiresAt }, sent)
  letters.send('lasting', letter, sent)

  expect(waiting(expiry - 1)).toEqual(['opened', 'missed', 'lasting'])
  // The stored whole second has no fraction, which as text sorts after the same second with one.
  for (const now of [expiry, expiry + 1]) {
    expect(waiting(now)).toEqual(['lasting'])
    expect(letters.receipt('missed', now)).toMatchObject({ state: 'expired', expiresAt })
  }
  // It was on the board before it expired and is opened after.
  expect(letters.markRead('opened', reader, expiry + 1)).toBe(true)
  expect(letters.receipt('opened', expiry + 1)?.state).toBe('read')

  // Sent again with a later expiry it waits again, in its old place; without one it no longer expires.
  const later = { ...letter, expiresAt: '2026-01-03T00:00:00Z' }
  expect(letters.send('missed', later, expiry + 1)).toBe('kept')
  expect(waiting(expiry + 1)).toEqual(['missed', 'lasting'])
  expect(letters.send('missed', letter, expiry + 1)).toBe('kept')
  expect(letters.receipt('missed')).toMatchObject({ state: 'waiting', expiresAt: null })
})

test('a letter is deleted 90 days after it expired, at the next send', () => {
  const db = new Database(':memory:')
  migrate(db)
  const letters = new LetterStore(db)
  const recipient = { deviceId: crypto.randomUUID() }
  const letter = { recipient, title: 'Title', body: 'Body', flavor: 'Flavor' }
  const day = (n: number) => Date.parse('2026-01-01T00:00:00Z') + n * 24 * 60 * 60 * 1000
  letters.send('old', { ...letter, expiresAt: '2026-01-02T00:00:00Z' }, day(0))
  letters.send('lasting', letter, day(0))
  letters.send('next', letter, day(90))
  expect(letters.receipt('old')?.state).toBe('expired')
  letters.send('later', letter, day(92))
  expect(letters.receipt('old')).toBeNull()
  expect(letters.receipt('lasting')?.state).toBe('waiting')
})
