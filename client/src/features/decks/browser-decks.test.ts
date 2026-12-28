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
