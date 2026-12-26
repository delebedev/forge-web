import { expect, test } from 'bun:test'
import { testCardIndex } from '@shared/cards/card-index-test-fixtures'
import { deckProblems } from './deck-problems'
import { libraryCard, type DeckContent, type LibraryCard } from './deck-value'

const rows = [
  { grpId: 1, name: 'Vorinclex', rulesText: 'Trample', canBeCommander: true },
  { grpId: 2, name: 'Thrasios', rulesText: 'Partner', canBeCommander: true },
  { grpId: 3, name: 'Tymna', rulesText: 'Partner', canBeCommander: true },
]
const index = testCardIndex(rows)
const card = (name: string): LibraryCard =>
  libraryCard(
    {
      grpId: rows.find((row) => row.name === name)!.grpId,
      name,
      manaCost: null,
      typeLine: 'Legendary Creature',
      rulesText: rows.find((row) => row.name === name)!.rulesText,
      rarity: null,
      colors: [],
      setCode: null,
      collectorNumber: null,
    },
    1,
  )
const deck = (leader: string | null, ...others: string[]): DeckContent => ({
  name: 'Deck',
  format: 'Commander',
  cards: others.map(card),
  sideboard: [],
  commandZone: leader ? [card(leader)] : [],
})
const partners = (value: DeckContent) =>
  deckProblems(value, [], index).partners.map((one) => one.name)

test('a second commander is offered only when the first allows one and the list holds it', () => {
  expect(partners(deck('Vorinclex', 'Thrasios', 'Tymna'))).toEqual([])
  expect(partners(deck('Thrasios', 'Vorinclex', 'Tymna'))).toEqual(['Tymna'])
  expect(partners(deck('Thrasios', 'Vorinclex'))).toEqual([])
})

test('a Commander deck without a commander asks for one of the cards that can lead it', () => {
  const problems = deckProblems(deck(null, 'Vorinclex', 'Tymna'), [], index)
  expect(problems.commanders?.map((one) => one.name)).toEqual(['Vorinclex', 'Tymna'])
  expect(problems.count).toBe(1)
})
