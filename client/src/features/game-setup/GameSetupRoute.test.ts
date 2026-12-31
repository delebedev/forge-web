import { describe, expect, it } from 'bun:test'
import type { GreStartConfig } from '@engine/runtime/start'
import type { DeckDetail } from '@shared/api/contracts'
import { asRecentUserDeck, recentDeckToDetail, isUnavailableDeck } from './recent-decks'
import {
  createGameSetupStarter,
  pickedDeckPlayable,
  restoredSetupDeck,
  setupPath,
} from './setup-game-start'

function selectedDeck(name: string): DeckDetail {
  return {
    id: name.toLowerCase(),
    name,
    colors: [],
    cards: [
      {
        name,
        quantity: 60,
        manaCost: null,
        typeLine: null,
        setCode: null,
        collectorNumber: null,
        colors: [],
        cmc: 0,
        power: null,
        toughness: null,
      },
    ],
    stats: {
      totalCards: 60,
      creatures: 0,
      nonCreatures: 0,
      lands: 60,
      manaCurve: {},
      averageCmc: 0,
    },
    hasCommander: false,
    content: null,
  }
}

it('opens Playtest Commander decks at four players and Constructed decks in a duel', () => {
  expect(setupPath(selectedDeck('Boros Burn'), true)).toBe('/play/game?format=constructed')
  const commander = { ...selectedDeck('Azorius'), hasCommander: true }
  expect(setupPath(commander, true)).toBe('/play/game?players=4')
  expect(setupPath(commander)).toBe('/play/game')
})

describe('recent constructed decks', () => {
  it('uses the first installed deck for retired ready-made picks, not account copies', () => {
    const first = { ...selectedDeck('Elven Rally'), id: 'precon:Elven Rally', content: '60 Forest' }
    const retired = ['Green Stompy', 'Red Burn', 'Blue Tempo', 'White Lifegain', 'Black Sacrifice']
    for (const name of retired) {
      const stored = { ...selectedDeck(name), id: `precon:${name}`, content: '60 Mountain' }
      expect(restoredSetupDeck(stored, [first])).toBe(first)
      const copy = { ...stored, name: `Pauper ${name}`, id: 'my-deck', userOwned: true }
      expect(restoredSetupDeck(copy, [first])).toBe(copy)
      expect(pickedDeckPlayable(copy, 'constructed', [])).toBe(true)
    }
  })

  it('hydrates grouped cards into the deck text sent to GRE', async () => {
    const summary = asRecentUserDeck({
      id: 'deck-1',
      name: 'Plains',
      format: 'Standard',
      mainDeck: [{ cardName: 'Plains', quantity: 60 }],
    })
    expect(summary).not.toBeNull()
    const deck = recentDeckToDetail(summary!)

    const starts: GreStartConfig[] = []
    const start = createGameSetupStarter({ start: (config) => starts.push(config) })
    expect(
      start({ gameType: 'constructed', mode: 'play', opponentDeckList: '60 Plains' }, deck),
    ).toEqual({ ok: true })
    expect(starts).toEqual([
      { seat1Deck: '60 Plains', seat2Deck: '60 Plains', deckId: 'deck-1', gameType: 'constructed' },
    ])
  })

  it('sends distinct selected play seats in order', async () => {
    const starts: GreStartConfig[] = []
    const start = createGameSetupStarter({ start: (config) => starts.push(config) })

    expect(
      start(
        { gameType: 'constructed', mode: 'play', opponentDeckList: '60 Island' },
        selectedDeck('Plains'),
      ),
    ).toEqual({ ok: true })
    expect(starts).toEqual([
      { seat1Deck: '60 Plains', seat2Deck: '60 Island', deckId: 'plains', gameType: 'constructed' },
    ])
  })

  it('starts a commander deck for both seats', async () => {
    const deck = '[Commander]\n1 Krenko, Mob Boss\n99 Mountain'
    const starts: GreStartConfig[] = []
    const start = createGameSetupStarter({ start: (config) => starts.push(config) })

    expect(
      start({ gameType: 'commander', mode: 'play', deckList: deck, opponentDeckList: deck }, null),
    ).toEqual({ ok: true })
    expect(starts).toEqual([{ seat1Deck: deck, seat2Deck: deck, gameType: 'commander' }])
  })

  it('rejects an unavailable selected deck before starting', async () => {
    const starts: GreStartConfig[] = []
    const start = createGameSetupStarter({ start: (config) => starts.push(config) })

    const result = start({ gameType: 'constructed', mode: 'play' }, null)

    expect(result).toEqual({
      ok: false,
      error:
        'The selected deck has cards unavailable in the local card database. Choose another deck or paste a decklist.',
      clearPlayerDeck: true,
    })
    expect(starts).toEqual([])
  })

  it('replaces the persisted summary-only selection left by the old auto-fill', () => {
    expect(
      isUnavailableDeck({
        id: 'deck-1',
        name: 'Playable-looking deck',
        colors: [],
        cards: [],
        stats: {
          totalCards: 60,
          creatures: 0,
          nonCreatures: 0,
          lands: 0,
          manaCurve: {},
          averageCmc: 0,
        },
        hasCommander: false,
        content: null,
      }),
    ).toBe(true)
  })

  it('replaces a persisted selection containing placeholder card names', () => {
    expect(
      isUnavailableDeck({
        id: 'deck-1',
        name: 'Unavailable deck',
        colors: [],
        cards: [
          {
            name: 'Card 99',
            quantity: 60,
            manaCost: null,
            typeLine: null,
            setCode: null,
            collectorNumber: null,
            colors: [],
            cmc: 0,
            power: null,
            toughness: null,
          },
        ],
        stats: {
          totalCards: 60,
          creatures: 0,
          nonCreatures: 0,
          lands: 0,
          manaCurve: {},
          averageCmc: 0,
        },
        hasCommander: false,
        content: null,
      }),
    ).toBe(true)
  })

  it('keeps a playable deck whatever its name is', () => {
    expect(isUnavailableDeck(selectedDeck('Burn test'))).toBe(false)
  })
})

describe('an unfinished Commander deck', () => {
  const unfinished = (commanders: number): DeckDetail => ({
    ...selectedDeck('Forest'),
    format: 'Commander',
    hasCommander: commanders > 0,
    stats: { ...selectedDeck('Forest').stats, totalCards: 99 },
  })

  it('starts no game, with a commander and too few cards or with none', () => {
    for (const [commanders, problem] of [
      [0, 'Choose a commander'],
      [1, '99/100 cards'],
    ] as const) {
      const deck = unfinished(commanders)
      const starts: GreStartConfig[] = []
      const start = createGameSetupStarter({ start: (config) => starts.push(config) })

      expect(start({ gameType: 'commander', mode: 'play' }, deck)).toMatchObject({
        ok: false,
        error: `Forest can’t be played yet: ${problem}. Finish it in Decks.`,
      })
      expect(starts).toEqual([])
      // Nor is it taken for either seat or a pod, in either format.
      expect(pickedDeckPlayable(deck, 'commander', [])).toBe(false)
      expect(pickedDeckPlayable(deck, 'constructed', [])).toBe(false)
    }
  })
})

it('is not filled into the seat from the last saved decks', () => {
  const summary = asRecentUserDeck({
    id: 'deck-2',
    name: 'Unfinished',
    format: 'Commander',
    mainDeck: [{ cardName: 'Forest', quantity: 99 }],
    commandZone: [],
  })
  expect(isUnavailableDeck(recentDeckToDetail(summary!))).toBe(true)
})
