import { expect, test } from 'bun:test'
import { lead, chooseCompanion, drop, replaceUnknown, putIn, fillWithLands } from './deck-changes'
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
  const fixed = replaceUnknown(deck, 'Pyrobalst', card('Pyroblast', 1), () => false)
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

const LEGENDS = ['Krenko, Mob Boss', 'Tymna the Weaver', 'Thrasios, Triton Hero']
test.each([
  [99, ['Krenko, Mob Bos'], 'Krenko, Mob Boss', 1],
  [98, ['Tymna the Weaver', 'Thrasios'], 'Thrasios, Triton Hero', 2],
  // A hundred cards without it: the sideboard is only a sideboard.
  [100, ['Krenko, Mob Bos'], 'Krenko, Mob Boss', 0],
  [98, ['Abrade', 'Krenko, Mob Bos'], 'Krenko, Mob Boss', 0],
])('%d cards and sideboard %j with %s found give %d commanders', (main, side, name, commanders) => {
  const unknown = side.at(-1)!
  const deck: DeckContent = {
    name: 'Imported Commander deck',
    format: 'Commander',
    cards: [card('Mountain', main)],
    sideboard: side.map((other) => card(other, 1, other !== unknown)),
    commandZone: [],
  }
  const found = replaceUnknown(deck, unknown, card(name, 1), (other) => LEGENDS.includes(other))
  expect(found.cards).toMatchObject([{ name: 'Mountain', quantity: main }])
  expect(found.commandZone).toHaveLength(commanders)
  expect(found.sideboard).toHaveLength(commanders ? 0 : side.length)
  const rows = commanders ? found.commandZone : found.sideboard
  expect(rows.map((row) => row.name).sort()).toEqual([...side.slice(0, -1), name].sort())
})

test('a name settled in the main deck leaves a sideboard legend where it is', () => {
  const deck: DeckContent = {
    name: 'Imported Commander deck',
    format: 'Commander',
    cards: [card('Mountain', 98), card('Krenko, Mob Bos', 1, false)],
    sideboard: [card('Tymna the Weaver', 1)],
    commandZone: [],
  }
  const canLead = (name: string) => LEGENDS.includes(name)
  const found = replaceUnknown(deck, 'Krenko, Mob Bos', card('Krenko, Mob Boss', 1), canLead)
  expect(found.commandZone).toEqual([])
  expect(found.cards.map(({ name }) => name).sort()).toEqual(['Krenko, Mob Boss', 'Mountain'])
  expect(found.sideboard).toMatchObject([{ name: 'Tymna the Weaver', quantity: 1 }])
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

test('new basics use the edition already in the sideboard', () => {
  const printing = { setCode: 'NEO', collectorNumber: '301' }
  const forest = { ...card('Forest', 1), typeLine: 'Basic Land — Forest' }
  const deck = {
    name: 'Growth',
    format: 'Timeless',
    cards: [{ ...card('Giant Growth', 1), manaCost: '{G}', colors: ['G'] }],
    commandZone: [],
    sideboard: [{ ...forest, printing }],
  }
  expect(putIn(deck, forest).cards.at(-1)?.printing).toEqual(printing)
  expect(fillWithLands(deck, 4).cards.at(-1)?.printing).toEqual(printing)
})

test('choosing a companion keeps the sideboard printing', () => {
  const pick = card('Lurrus of the Dream-Den', 1)
  const printing = { setCode: 'IKO', collectorNumber: '355' }
  const deck = {
    name: 'Cats',
    format: 'Timeless',
    cards: [],
    commandZone: [],
    sideboard: [{ ...pick, printing }],
  }
  expect(chooseCompanion(deck, [pick])).toMatchObject({
    sideboard: [],
    companions: [{ ...pick, printing }],
  })
})

test('adding the first commander uses the edition in the sideboard', () => {
  const pick = card('Krenko, Mob Boss', 1)
  const printing = { setCode: 'DDN', collectorNumber: '52' }
  const deck = {
    name: 'Goblins',
    format: 'Commander',
    cards: [],
    commandZone: [],
    sideboard: [{ ...pick, printing }],
  }
  expect(lead(deck, pick).commandZone).toEqual([{ ...pick, printing }])
})
