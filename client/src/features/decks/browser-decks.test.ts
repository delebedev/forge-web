import { deckDetailToGreDeck } from '@engine/runtime/gre-match'
import { testCardIndex } from '@shared/cards/card-index-test-fixtures'
import { plainDecklist } from '@shared/cards/parse-decklist'
import { changeCardQuantity } from './deck-editing'
import { importedContent, cardMetadata, savedDeck } from './deck-value'
import { storedDeck } from './deck-session'
import { expect, test } from 'bun:test'
import type { PageStorage } from '@shared/browser-storage'
import { BROWSER_DECKS_KEY, BrowserDecks, NOT_KEPT, isBrowserDeck } from './browser-decks'
import type { StoredDeck } from './deck-session'

const deck = (name: string, quantity = 4): StoredDeck => ({
  name,
  format: 'Timeless',
  mainDeck: [{ cardName: 'Forest', quantity }],
  sideboard: [],
  commandZone: [],
})

function memory(full = false): PageStorage & { items: Map<string, string> } {
  const items = new Map<string, string>()
  return {
    items,
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => !full && !!items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
  } as PageStorage & { items: Map<string, string> }
}

async function saved(decks: BrowserDecks, ...args: Parameters<BrowserDecks['write']>) {
  const result = await decks.write(...args)
  if (!('saved' in result)) {
    throw new Error('refused')
  }
  return result
}

test('a deck is kept in this browser, changed in place and deleted', async () => {
  const storage = memory()
  const decks = new BrowserDecks(storage)
  const first = (await saved(decks, null, deck('Elves'), null)).saved
  expect(isBrowserDeck(first.id)).toBe(true)
  await saved(decks, first.id, deck('Elves', 5), deck('Elves'))
  expect(new BrowserDecks(storage).find(first.id)).toMatchObject({
    mainDeck: [{ cardName: 'Forest', quantity: 5 }],
  })
  expect(decks.list()).toHaveLength(1)
  decks.delete(first.id)
  expect(decks.list()).toEqual([])
})

test('the same list pasted twice does not overwrite the first copy', async () => {
  const decks = new BrowserDecks(memory())
  const first = (await saved(decks, null, deck('Imported deck'), null)).saved
  const second = (await saved(decks, null, deck('Imported deck'), null)).saved
  expect(second.id).not.toBe(first.id)
  expect(decks.list()).toHaveLength(2)
})

test('a deck changed in another tab comes back instead of being overwritten', async () => {
  const decks = new BrowserDecks(memory())
  const { id } = (await saved(decks, null, deck('Elves'), null)).saved
  await saved(decks, id, deck('Elves', 8), deck('Elves'))
  expect(await decks.write(id, deck('Elves', 6), deck('Elves'))).toMatchObject({
    newer: { mainDeck: [{ quantity: 8 }] },
  })
  expect(decks.find(id)!.mainDeck[0]!.quantity).toBe(8)
})

test('full storage says the deck is not kept, and an unreadable deck hides no other', async () => {
  expect(await saved(new BrowserDecks(memory(true)), null, deck('Elves'), null)).toMatchObject({
    problem: NOT_KEPT,
  })
  const storage = memory()
  const decks = new BrowserDecks(storage)
  await saved(decks, null, deck('Elves'), null)
  const stored = JSON.parse(storage.items.get(BROWSER_DECKS_KEY)!) as unknown[]
  storage.items.set(BROWSER_DECKS_KEY, JSON.stringify([{ id: 3 }, ...stored]))
  expect(decks.list().map((one) => one.name)).toEqual(['Elves'])
  storage.items.set(BROWSER_DECKS_KEY, 'not json')
  expect(decks.list()).toEqual([])
})

test('a companion survives reload and clearing it changes the saved version', async () => {
  const storage = memory()
  const decks = new BrowserDecks(storage)
  const choice = {
    ...deck('Companion'),
    format: 'Commander',
    companions: [{ cardName: 'Lurrus of the Dream-Den', quantity: 1 }],
  }
  const { saved: first } = await saved(decks, null, choice, null)
  expect(new BrowserDecks(storage).find(first.id)?.companions).toEqual(choice.companions)
  await saved(decks, first.id, { ...choice, companions: [] }, choice)
  expect(decks.find(first.id)?.companions ?? []).toEqual([])
  expect(await decks.write(first.id, choice, choice)).toHaveProperty('newer')
})

test('the first valid printing survives merging, save, reopen, edit, export and launch', async () => {
  const index = testCardIndex(
    [
      { grpId: 3, name: 'Forest', types: 'Land' },
      { grpId: 4, name: 'Plains', types: 'Land' },
    ],
    [],
    {
      'p:ABC:01a': ['Forest', '1|ffeeddcc-1234-5678-9abc-000000000000|Painter'],
      'p:DEF:2': ['Forest', '2|ff40|Other'],
    },
  )
  const read = plainDecklist(
    '1 Forest (ABC) 7\n1 Forest (abc) 01a\n2 Forest (DEF) 2\n1 Plains (ABC) 01a\nSideboard\n1 Forest',
    index,
  )
  if (typeof read === 'string') {
    throw new Error(read)
  }
  const draft = importedContent('Groves', read, 'Timeless')
  const ref = { setCode: 'ABC', collectorNumber: '01a' }
  expect(draft.cards[0]).toMatchObject({ printing: ref, quantity: 4 })
  expect(draft.cards[1]?.printing).toBeUndefined()
  const storage = memory()
  const first = (await saved(new BrowserDecks(storage), null, storedDeck(draft), null)).saved
  const row = new BrowserDecks(storage).find(first.id)!
  const deck = savedDeck(row, cardMetadata([row], index))
  expect(deck.sideboard[0]?.printing).toEqual(ref)
  expect(deckDetailToGreDeck(deck)).toBe(
    '[Deck]\n4 Forest (ABC) 01a\n1 Plains\n[Sideboard]\n1 Forest (ABC) 01a',
  )
  const cards = changeCardQuantity(deck.cards, deck.cards[0]!, 1)
  expect(storedDeck({ ...deck, cards }).mainDeck[0]).toEqual({
    cardName: 'Forest',
    quantity: 5,
    printing: ref,
  })
})

test('a previous page rewriting its whole library leaves printed decks alone', async () => {
  const storage = memory()
  const library = new BrowserDecks(storage)
  const old = (await saved(library, null, deck('Old'), null)).saved
  const printed = deck('New')
  printed.mainDeck[0]!.printing = { setCode: 'NEO', collectorNumber: '301' }
  const recent = (await saved(library, null, printed, null)).saved
  storage.setItem(BROWSER_DECKS_KEY, JSON.stringify([{ ...old, name: 'Renamed' }]))
  expect(library.find(old.id)?.name).toBe('Renamed')
  expect(library.find(recent.id)?.mainDeck).toEqual(printed.mainDeck)
  await saved(library, recent.id, deck('New', 2), printed)
  expect(library.find(recent.id)?.mainDeck).toEqual(deck('New', 2).mainDeck)
  library.delete(recent.id)
  expect(library.list().map((d) => d.id)).toEqual([old.id])
})
