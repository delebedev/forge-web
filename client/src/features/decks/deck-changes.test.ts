import { expect, test } from 'bun:test'
import { replaceUnknown } from './deck-changes'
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
