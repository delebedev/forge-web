import { afterEach, describe, expect, it } from 'bun:test'
import { gameFormat } from './start'
import type { DeckDetail } from '@shared/api/contracts'
import { DEFAULT_GRE_OPPONENT_DECK, DEFAULT_GRE_PLAYER_DECK } from './gre-match'
import {
  challengeToGreStartConfig,
  devDefaultGreStartConfig,
  gameSetupToGreStartConfig,
  loadStoredDeck,
  puzzleToGreStartConfig,
  saveStoredDeck,
} from './gre-launch'
import { pastedDeckId } from '@shared/cards/pasted-deck-id'
import { forgetPageWritesForTest } from '@shared/browser-storage'
import { replaceBrowserStorage, STORAGE_FAILURES } from '@shared/testing/storage-failures'

function deck(content: string | null): DeckDetail {
  return {
    id: 'deck-1',
    name: 'Saved Deck',
    colors: [],
    cards: content
      ? []
      : [
          {
            name: 'Plains',
            quantity: 2,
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
    stats: { totalCards: 0, creatures: 0, nonCreatures: 0, lands: 0, manaCurve: {}, averageCmc: 0 },
    hasCommander: false,
    content,
  }
}

it('a remembered pasted deck loses the name older versions kept in its id', () => {
  const pasted = deck('[Deck]\n60 Mountain')
  saveStoredDeck('test:pasted', { ...pasted, id: 'pasted:Saved Deck' })
  const loaded = loadStoredDeck('test:pasted')
  expect(loaded).toMatchObject({ id: pastedDeckId('[Deck]\n60 Mountain'), name: 'Saved Deck' })
})

describe('gameSetupToGreStartConfig', () => {
  it('launches solo Archenemy with the other three decks', () => {
    const config = gameSetupToGreStartConfig(
      {
        gameType: 'commander',
        mode: 'play',
        archenemy: true,
        deckList: '1 Krenko, Mob Boss',
        opponentDeckList: '1 Giada, Font of Hope',
        additionalAiDecks: ['1 Teval, the Balanced Scale', '1 Vivi Ornitier'],
      },
      null,
    )
    expect(config.archenemy).toBe(true)
    expect(config.additionalAiDecks).toEqual(['1 Teval, the Balanced Scale', '1 Vivi Ornitier'])
    expect(gameFormat('commander', config)).toBe('commander-archenemy')
  })

  it('preserves a fixed seed for local starts', () => {
    expect(
      gameSetupToGreStartConfig(
        {
          gameType: 'constructed',
          mode: 'play',
          deckList: '60 Mountain',
          opponentDeckList: '60 Island',
          seed: 42,
        },
        null,
      ),
    ).toMatchObject({ seed: 42 })
  })

  it('takes both decks as lists', () => {
    const config = gameSetupToGreStartConfig(
      { gameType: 'constructed', mode: 'play', deckList: '1 Shock', opponentDeckList: '1 Opt' },
      null,
    )

    expect(config).toEqual({ seat1Deck: '1 Shock', seat2Deck: '1 Opt', gameType: 'constructed' })
  })

  it('falls back to the picked deck content when no paste text is given', () => {
    const config = gameSetupToGreStartConfig(
      { gameType: 'constructed', mode: 'play', opponentDeckList: '1 Mountain' },
      deck('1 Island'),
    )

    expect(config).toEqual({
      seat1Deck: '1 Island',
      seat2Deck: '1 Mountain',
      deckId: 'deck-1',
      gameType: 'constructed',
    })
  })
})

it('builds puzzle and dev GRE configs', () => {
  expect(puzzleToGreStartConfig('combat.pzl')).toEqual({
    challengeId: 'combat.pzl',
    gameType: 'puzzle',
    returnPath: '/challenges',
    label: 'combat.pzl',
  })
  expect(
    puzzleToGreStartConfig('scry-wall-of-runes', {
      name: 'Scry Wall of Runes',
      objective: 'Win within 10 turns. Put the revealed card on the bottom.',
    }),
  ).toEqual({
    challengeId: 'scry-wall-of-runes',
    gameType: 'puzzle',
    returnPath: '/challenges',
    label: 'Scry Wall of Runes',
    objective: 'Win within 10 turns. Put the revealed card on the bottom.',
  })
  expect(devDefaultGreStartConfig()).toEqual({
    seat1Deck: DEFAULT_GRE_PLAYER_DECK,
    seat2Deck: DEFAULT_GRE_OPPONENT_DECK,
    gameType: 'constructed',
  })
})

it('keeps challenge context and returns dev play to the launcher', () => {
  expect(
    challengeToGreStartConfig({
      id: 'bolt-face',
      name: 'Find lethal',
      objective: 'Win this turn.',
    }),
  ).toEqual({
    challengeId: 'bolt-face',
    gameType: 'puzzle',
    returnPath: '/challenges',
    label: 'Find lethal',
    objective: 'Win this turn.',
  })
})

describe('stored deck without browser storage', () => {
  let restore = () => {}
  afterEach(() => {
    restore()
    forgetPageWritesForTest()
  })

  for (const [failure, open] of Object.entries(STORAGE_FAILURES)) {
    it(`keeps the chosen deck for the page when ${failure}`, () => {
      restore = replaceBrowserStorage(open)
      expect(() => saveStoredDeck('forge:test:deck', deck('20 Mountain'))).not.toThrow()
      expect(loadStoredDeck('forge:test:deck')?.content).toBe('20 Mountain')
    })
  }
})
