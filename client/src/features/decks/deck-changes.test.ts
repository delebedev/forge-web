import { expect, test } from 'bun:test'
import { drop, replaceUnknown } from './deck-changes'
import { deckProblems } from './deck-problems'
import { hydratedCard, type DeckContent } from './deck-value'

const card = (cardName: string, quantity: number, known = true) =>
  hydratedCard(
    { cardName, quantity },
    known ? ({ name: cardName, types: 'Instant' } as never) : undefined,
  )

test('one correction settles a misspelling where the list had it, in both sections', () => {
  const deck: DeckContent = {
    name: 'Deck',
    format: 'Timeless',
    cards: [card('Mountain', 58), card('Pyrobalst', 2, false)],
    sideboard: [card('Abrade', 4), card('Pyrobalst', 1, false)],
    commandZone: [],
  }
  const index = {} as never
  expect(deckProblems(deck, [], index).unknown).toMatchObject([{ name: 'Pyrobalst', quantity: 3 }])
  const fixed = replaceUnknown(deck, 'Pyrobalst', card('Pyroblast', 1))
  expect(fixed.cards).toMatchObject([
    { name: 'Mountain', quantity: 58 },
    { name: 'Pyroblast', quantity: 2 },
  ])
  expect(fixed.sideboard).toMatchObject([
    { name: 'Abrade', quantity: 4 },
    { name: 'Pyroblast', quantity: 1 },
  ])
  expect(deckProblems(fixed, [], index).count).toBe(0)
})

test('a misspelled commander pasted as the only sideboard card leads the deck once found', () => {
  const deck: DeckContent = {
    name: 'Imported Commander deck',
    format: 'Commander',
    cards: [card('Mountain', 99)],
    sideboard: [card('Krenko, Mob Bos', 1, false)],
    commandZone: [],
  }
  const krenko = card('Krenko, Mob Boss', 1)
  expect(replaceUnknown(deck, 'Krenko, Mob Bos', krenko, true)).toMatchObject({
    cards: [{ name: 'Mountain', quantity: 99 }],
    sideboard: [],
    commandZone: [{ name: 'Krenko, Mob Boss', quantity: 1 }],
  })
  expect(replaceUnknown(deck, 'Krenko, Mob Bos', krenko).sideboard).toMatchObject([
    { name: 'Krenko, Mob Boss' },
  ])
})

test('a card dropped from the sideboard stays in the main deck', () => {
  const bolts = [card('Lightning Bolt', 4)]
  const deck: DeckContent = {
    name: 'Deck',
    format: 'Timeless',
    cards: bolts,
    sideboard: [card('Lightning Bolt', 2)],
    commandZone: [],
  }
  expect(drop(deck, 'Lightning Bolt', true)).toMatchObject({ cards: bolts, sideboard: [] })
  expect(drop(deck, 'Lightning Bolt')).toMatchObject({ cards: [], sideboard: [] })
})
