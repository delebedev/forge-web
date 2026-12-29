import { expect, test } from 'bun:test'
import { libraryCard } from './deck-value'
import { cardProblems, changeCardQuantity, legalityErrors } from './deck-editing'

const card = libraryCard(
  {
    grpId: 1,
    name: 'Relentless Rats',
    colors: ['B'],
    manaCost: '{1}{B}{B}',
    typeLine: 'Creature',
    setCode: null,
    collectorNumber: null,
    rarity: null,
    score: null,
  },
  2,
)

test('draft quantity changes do not invent a four-copy limit or mutate the original rows', () => {
  const rows = [{ ...card, quantity: 5 }]
  expect(changeCardQuantity(rows, card, 1)).toEqual([{ ...card, quantity: 6 }])
  expect(rows[0]!.quantity).toBe(5)
  expect(changeCardQuantity([card], card, -2)).toEqual([])
})

test('an error marks every card it names, and none whose name only starts another', () => {
  const swamps = "This deck has cards outside its commanders' color identity: Swamp, Bog."
  const copies = 'Forest Bear allows at most 4 copies across the main deck and sideboard.'
  expect(
    cardProblems([swamps, copies], ['Forest', 'Forest Bear', 'Swamp', 'Bog // Fen', 'Bear']),
  ).toEqual(
    new Map([
      ['Swamp', swamps],
      ['Bog // Fen', swamps],
      ['Forest Bear', copies],
    ]),
  )
})

test('an unfinished deck is not a problem of its cards', () => {
  expect(
    legalityErrors([
      'Commander decks need 100 cards; this one has 12.',
      // What the engine says of a commander on its own.
      'No valid cards in deck',
      'Other',
    ]),
  ).toEqual(['Other'])
})
