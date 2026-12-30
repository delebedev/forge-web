import { deckSections } from '../../../../content/decks/starter-decks'
import { storedDeck } from './deck-session'
import { testCardIndex } from '@shared/cards/card-index-test-fixtures'
import { expect, test } from 'bun:test'
import {
  cardMetadata,
  deckSummary,
  importedContent,
  libraryCard,
  savedDeck,
  type DeckView,
} from './deck-value'
import type { DecklistCard } from '@shared/api/contracts'

const entry = (grpId: number, quantity: number): DecklistCard => ({
  grpId,
  quantity,
  card: {
    grpId,
    name: `Card ${grpId}`,
    manaCost: '{R}',
    typeLine: 'Instant',
    rarity: null,
    colors: ['R'],
    setCode: null,
    collectorNumber: null,
    score: null,
  },
})

test('imported aliases merge quantities within each section without changing identities or metadata', () => {
  const deck = importedContent(
    'Aliases',
    {
      mainboard: [entry(1, 1), entry(2, 2), entry(1, 2)],
      sideboard: [entry(1, 2), entry(1, 3)],
      commandZone: [entry(3, 1), entry(3, 1)],
    },
    'Timeless',
  )
  expect(deck.cards).toMatchObject([
    { name: 'Card 1', quantity: 3, colors: ['R'], manaCost: '{R}' },
    { name: 'Card 2', quantity: 2 },
  ])
  expect(deck.sideboard).toMatchObject([{ name: 'Card 1', quantity: 5 }])
  expect(deck.commandZone).toMatchObject([{ name: 'Card 3', quantity: 2 }])
})

test('existing saved duplicate rows reopen as one counted identity per section', () => {
  const wire: DeckView = {
    id: 'saved',
    playerId: 'account',
    name: 'Duplicates',
    format: 'Timeless',
    mainDeck: [
      { cardName: 'Shock', quantity: 1 },
      { cardName: 'Shock', quantity: 2 },
    ],
    sideboard: [
      { cardName: 'Shock', quantity: 2 },
      { cardName: 'Shock', quantity: 3 },
    ],
    commandZone: [],
  }
  const deck = savedDeck(wire, new Map())
  expect(deck.cards).toMatchObject([{ name: 'Shock', quantity: 3 }])
  expect(deck.sideboard).toMatchObject([{ name: 'Shock', quantity: 5 }])
  expect(deck.stats.totalCards).toBe(3)
  expect(deck.content).toBe('[Deck]\n3 Shock\n[Sideboard]\n5 Shock')
  expect(wire.mainDeck).toHaveLength(2)
})

test('the saved deck summary counts cards even before the index loads', () => {
  const list = {
    id: 'saved',
    playerId: 'player',
    name: 'Forests',
    format: 'Timeless',
    mainDeck: [{ cardName: 'Forest', quantity: 60 }],
    sideboard: [],
    commandZone: [],
  }
  const deck = savedDeck(list, cardMetadata([list], null))
  const summary = deckSummary(deck)
  expect(deck.metadataComplete).toBeUndefined()
  expect(summary.metadataComplete).toBeUndefined()
  expect(summary.cardCount).toBe(60)
  expect(summary.coverName).toBeUndefined()
})

test('a raw recovered row cannot become a deck-cover image lookup', () => {
  const deck = savedDeck(
    {
      id: 'saved',
      name: 'Recovered deck',
      format: 'Timeless',
      mainDeck: [{ cardName: 'RejectedRowMarker example', quantity: 1 }],
      sideboard: [],
      commandZone: [],
    },
    new Map(),
  )
  expect(deckSummary(deck).coverName).toBeUndefined()
  deck.cards.push(libraryCard(entry(7, 1).card, 1))
  expect(deckSummary(deck).coverName).toBe('Card 7')
})

test('a declared cover takes precedence without changing the fallback for player decks', () => {
  const list = {
    id: 'saved',
    name: 'Elves',
    format: 'Timeless',
    mainDeck: [
      { cardName: 'Forest', quantity: 59, printing: { setCode: 'M21', collectorNumber: '274' } },
      { cardName: 'Elvish Mystic', quantity: 1 },
    ],
    sideboard: [],
    commandZone: [],
  }
  const index = testCardIndex([
    { grpId: 1, name: 'Forest', types: 'Basic Land' },
    { grpId: 2, name: 'Elvish Mystic', types: 'Creature' },
  ])
  const deck = savedDeck(list, cardMetadata([list], index))
  expect(deckSummary(deck)).toMatchObject({
    coverName: 'Forest',
    coverPrinting: { setCode: 'M21', collectorNumber: '274' },
  })
  const declared = deckSummary({ ...deck, coverName: 'Elvish Mystic', userOwned: false })
  expect(declared.coverName).toBe('Elvish Mystic')
  expect(declared.coverPrinting).toBeUndefined()
})

test('an imported companion takes one sideboard slot and stays outside the starting deck', () => {
  const deck = importedContent(
    'Constructed',
    {
      mainboard: [entry(1, 60)],
      sideboard: [entry(2, 1), entry(3, 1)],
      companions: [entry(2, 1)],
      commandZone: [],
    },
    'Timeless',
  )
  expect(deck.cards).toMatchObject([{ name: 'Card 1', quantity: 60 }])
  expect(deck.companions).toMatchObject([{ name: 'Card 2', quantity: 1 }])
  expect(deck.sideboard).toMatchObject([{ name: 'Card 3', quantity: 1 }])
})

test('opening and copying another seat counts the card and keeps its edition separate from the name', () => {
  const text = '[Deck]\n4 Forest (NEO) 301'
  const view = { id: 'other', name: 'Seat two', format: 'Timeless', ...deckSections(text) }
  const index = testCardIndex([{ grpId: 1, name: 'Forest', types: 'Basic Land' }])
  const opened = savedDeck(view, cardMetadata([view], index))
  expect(opened.metadataComplete).toBe(true)
  expect(opened.stats.totalCards).toBe(4)
  expect(opened.content).toBe(text)
  expect(storedDeck(opened).mainDeck).toEqual([
    { cardName: 'Forest', quantity: 4, printing: { setCode: 'NEO', collectorNumber: '301' } },
  ])
})
