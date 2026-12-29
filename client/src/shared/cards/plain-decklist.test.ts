import { expect, test } from 'bun:test'
import plain from '../../../../browser-engine/src/test/resources/plain-decklists.json'
import { testCardIndex } from './card-index-test-fixtures'
import { readPlainDecklist } from './plain-decklist'

const index = testCardIndex(plain.cards.map((card, grpId) => ({ ...card, grpId })))

// WebDecklistTest.kt reads the same lists with the engine's import.
test.each(plain.lists)('$name', ({ text, mainboard, sideboard, commandZone }) => {
  const read = readPlainDecklist(text, index)
  if (typeof read === 'string') {
    throw new Error(`Left to the engine: ${read}`)
  }
  const rows = (cards: typeof read.mainboard) =>
    cards.map(({ card, quantity }) => [quantity, card.name])
  expect({
    mainboard: rows(read.mainboard),
    sideboard: rows(read.sideboard),
    commandZone: rows(read.commandZone),
  }).toEqual({ mainboard, sideboard, commandZone })
})

test.each([
  ['60 Mountain [Land]', 'layout'],
  ['1 Mountain ^Have,#37d67a^', 'layout'],
  ['60 Mountain # basics', 'layout'],
  ['60 Mountain|FDN|1', 'layout'],
  ['60 "Mountain"', 'layout'],
  ['60,Mountain', 'layout'],
  ['Mountain', 'layout'],
  ['0 Mountain', 'layout'],
  ['SB: 1 Mountain', 'layout'],
  ['// Lands\n60 Mountain', 'layout'],
  ['Deck (60)\n60 Mountain', 'layout'],
  ['Maybeboard\n1 Mountain', 'layout'],
  ['Lands\n60 Mountain', 'layout'],
  ['Name Goblins\nDeck\n60 Mountain', 'layout'],
  ['About\nName Goblins, Quantity\n\nDeck\n60 Mountain', 'layout'],
  ['About\nName Goblins\n60 Mountain', 'layout'],
  ['60 Mountain\n\n4 Lightning Bolt', 'blank_line'],
  ['Deck\n\nSideboard', 'no_cards'],
  ['1 Lightning Bolt // Missing Face', 'unknown_name'],
] as const)('leaves %j to the engine: %s', (text, reason) => {
  expect(readPlainDecklist(text, index)).toBe(reason)
})

test('leaves a text longer than the engine takes for the engine to refuse', () => {
  expect(readPlainDecklist(`60 Mountain${' '.repeat(20_000)}`, index)).toBe('size')
})
