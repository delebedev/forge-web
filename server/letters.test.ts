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
  const letter = { playerId: 'p1', title: 'Title', body: 'Body', flavor: 'Flavor' }
  // A whole second is stored without a fraction, which sorts after the same second with one.
  letters.send('first', letter, Date.parse('2026-01-02T12:00:00.000Z'))
  letters.send('second', letter, Date.parse('2026-01-02T12:00:00.500Z'))
  expect(letters.unread('p1').map((l) => l.id)).toEqual(['first', 'second'])
})
