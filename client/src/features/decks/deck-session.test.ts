import { expect, test } from 'bun:test'
import { DeckSession, storedDeck, type DeckKeeper, type StoredDeck } from './deck-session'
import type { DeckContent, DeckView } from './deck-value'

const content = (name: string): DeckContent => ({
  name,
  format: 'Timeless',
  cards: [],
  sideboard: [],
  commandZone: [],
})
const view = (deck: StoredDeck, id = 'A'): DeckView => ({ id, playerId: 'me', ...deck })
const rename = (name: string) => (deck: DeckContent) => ({ ...deck, name })

/** A keeper that records what it was given and answers as [answer] says. */
function keeper(
  answer: (deck: StoredDeck) => ReturnType<DeckKeeper['write']> = (deck) =>
    Promise.resolve({ saved: view(deck) }),
) {
  const writes: { id: string | null; name: string; replaces: string | null }[] = []
  const kept: DeckKeeper = {
    write(id, deck, replaces) {
      writes.push({ id, name: deck.name, replaces: replaces?.name ?? null })
      return answer(deck)
    },
  }
  return { kept, writes }
}
const session = (kept: DeckKeeper, stored: DeckView | null = view(storedDeck(content('Old')))) =>
  new DeckSession(kept, (deck) => content(deck.name), content(stored?.name ?? 'New'), stored)

test('quick changes are saved together, after the deck they replace', async () => {
  const { kept, writes } = keeper()
  const open = session(kept)
  open.change(rename('One'))
  open.change(rename('Two'))
  expect(open.snapshot().save).toBe('unsaved')
  expect(writes).toEqual([])
  await new Promise((done) => setTimeout(done, 700))
  expect(writes).toEqual([{ id: 'A', name: 'Two', replaces: 'Old' }])
  expect(open.snapshot().save).toBe('saved')
})

test('leaving saves at once, and a change made while saving follows it', async () => {
  let finish = () => {}
  const { kept, writes } = keeper(
    (deck) => new Promise((done) => (finish = () => done({ saved: view(deck) }))),
  )
  const open = session(kept, null)
  open.change(rename('First'))
  const flushed = open.flush()
  open.change(rename('Second'))
  finish()
  await Promise.resolve()
  await Promise.resolve()
  finish()
  await flushed
  expect(writes).toEqual([
    { id: null, name: 'First', replaces: null },
    { id: 'A', name: 'Second', replaces: 'First' },
  ])
  expect(open.pending).toBe(false)
})

test('a failed save says why and goes out on the next try', async () => {
  let fails = true
  const { kept, writes } = keeper((deck) =>
    fails ? Promise.reject(new Error('No room')) : Promise.resolve({ saved: view(deck) }),
  )
  const open = session(kept)
  open.change(rename('Changed'))
  await open.flush()
  expect(open.snapshot()).toMatchObject({ save: 'failed', error: 'No room' })
  expect(open.pending).toBe(true)
  fails = false
  await open.flush()
  expect(open.snapshot()).toMatchObject({ save: 'saved', error: null })
  expect(writes).toHaveLength(2)
})

test('a newer deck from another tab is not overwritten until the player says which to keep', async () => {
  const other = view(storedDeck(content('Other tab')))
  let answers = 0
  const { kept, writes } = keeper((deck) =>
    Promise.resolve(answers++ ? { saved: view(deck) } : { newer: other }),
  )
  const open = session(kept)
  open.change(rename('Mine'))
  await open.flush()
  expect(open.snapshot().save).toBe('newer')
  open.change(rename('Mine again'))
  await open.flush()
  expect(writes).toHaveLength(1)

  await open.keepThis()
  expect(writes.at(-1)).toEqual({ id: 'A', name: 'Mine again', replaces: 'Other tab' })
  expect(open.snapshot().save).toBe('saved')
})

test('taking the newer deck drops the changes made here', async () => {
  const other = view(storedDeck(content('Other tab')))
  const { kept, writes } = keeper(() => Promise.resolve({ newer: other }))
  const open = session(kept)
  open.change(rename('Mine'))
  await open.flush()
  open.takeNewer()
  expect(open.snapshot()).toMatchObject({ save: 'saved', deck: { name: 'Other tab' } })
  await open.flush()
  expect(writes).toHaveLength(1)
})

test('a deleted deck is not saved again', async () => {
  const { kept, writes } = keeper()
  const open = session(kept)
  open.change(rename('Changed'))
  open.discard()
  await open.flush()
  expect(writes).toEqual([])
})
