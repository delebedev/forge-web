import { expect, test } from 'bun:test'
import { testCardIndex } from '@shared/cards/card-index-test-fixtures'
import { identityHint } from '@shared/cards/commander'
import { stepDown } from './deck-changes'
import { deckProblems } from './deck-problems'
import { libraryCard, type DeckContent, type LibraryCard } from './deck-value'

const rows = [
  { grpId: 4, name: 'Ajani', rulesText: 'Flying', canBeCommander: true },
  { grpId: 5, name: 'Lightning Bolt', rulesText: 'Deals 3 damage.' },
  { grpId: 6, name: 'Swamp', rulesText: '' },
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

test('colors are the engine’s to judge: a commander’s color indicator refuses nothing here', () => {
  // Ajani's red is an indicator on the back face, in none of the mana symbols.
  const problems = deckProblems(deck('Ajani', 'Lightning Bolt'), [], index)
  expect(problems.cards.size).toBe(0)
  expect(problems.count).toBe(0)
})

test('a card the engine rejects for its colors is marked', () => {
  const error = "Commander deck has cards outside its commanders' color identity: Swamp."
  const problems = deckProblems(deck('Ajani', 'Lightning Bolt', 'Swamp'), [error], index)
  expect([...problems.cards]).toEqual([['Swamp', 'Not in Ajani’s colors']])
  expect(problems.other).toEqual([])
  expect(problems.count).toBe(1)
})

test('a color error that names no card of the deck still keeps it from a game', () => {
  const error = "Commander deck has cards outside its commanders' color identity."
  const problems = deckProblems(deck('Ajani', 'Lightning Bolt'), [error], index)
  expect(problems.other).toEqual([error])
  expect(problems.count).toBe(1)
})

test('Add cards narrows to no colors where a back face may carry an indicator', () => {
  const front = card('Ajani')
  const faced = { ...front, manaCost: '{1}{W}', linkedFaces: [{ ...front, manaCost: null }] }
  expect(identityHint([faced as unknown as LibraryCard])).toBeNull()
  expect(identityHint([{ ...front, manaCost: '{1}{W}' }])).toEqual(new Set(['W']))
})

test('a missing saved companion stays fixable and blocks play', () => {
  const choice = { ...card('Ajani'), name: 'Missing card' }
  const result = deckProblems(
    { ...deck('Vorinclex'), companions: [choice] },
    ['Card not found: Missing card'],
    index,
  )
  expect(result.cards.get(choice.name)).toContain('Choose another')
  expect(result.count).toBe(1)
})

test('a card pasted into the command zone steps down with all its copies', () => {
  const pasted = deck('Ajani')
  pasted.commandZone.push({ ...card('Swamp'), quantity: 99 })
  const { commandZone, cards } = stepDown(pasted, card('Swamp'))
  expect(commandZone.map(({ name }) => name)).toEqual(['Ajani'])
  expect(cards.map(({ name, quantity }) => [name, quantity])).toEqual([['Swamp', 99]])
})
