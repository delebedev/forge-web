import { describe, expect, it } from 'bun:test'
import type { GreStartConfig } from '@engine/runtime/start'
import type { DeckDetail, DecklistCard, ParseDecklistResponse } from '@shared/api/contracts'
import {
  deckBoxFormat,
  deckBoxGameType,
  pastedDeckGame,
  pastedDeckName,
  readyMadeGame,
} from './deck-box-game'
import { createGameSetupStarter } from './setup-game-start'

const row = (name: string, quantity: number): DecklistCard =>
  ({ grpId: quantity, quantity, card: { name } }) as DecklistCard

const list = (
  mainboard: DecklistCard[],
  commandZone: DecklistCard[] = [],
  sideboard: DecklistCard[] = [],
): ParseDecklistResponse => ({ mainboard, sideboard, commandZone })

const readyMade = (name: string, commander = false): DeckDetail =>
  ({
    id: `precon:${name}`,
    name,
    content: `deck ${name}`,
    hasCommander: commander,
    cards: [],
    stats: { totalCards: commander ? 100 : 60 },
  }) as unknown as DeckDetail

describe('deck box game type', () => {
  it('plays Commander when the list has a commander section', () => {
    const deck = list([row('Mountain', 99)], [row('Krenko, Mob Boss', 1)])
    expect(deckBoxGameType(deck)).toBe('commander')
    expect(pastedDeckName(deck)).toBe('Krenko, Mob Boss')
  })

  it('asks about 100 cards without a commander section', () => {
    expect(deckBoxGameType(list([row('Mountain', 60), row('Shock', 40)]))).toBe('choose')
  })

  it('plays Constructed otherwise, sideboard aside, and leaves size problems to the check', () => {
    expect(deckBoxGameType(list([row('Mountain', 60)], [], [row('Shock', 40)]))).toBe('constructed')
    expect(deckBoxGameType(list([row('Mountain', 20)]))).toBe('constructed')
    expect(deckBoxGameType(list([row('Mountain', 101)]))).toBe('constructed')
    expect(pastedDeckName(list([row('Mountain', 60)]))).toBe('Pasted deck')
  })

  it('checks each game type against its format rules', () => {
    expect(deckBoxFormat('commander')).toBe('Commander')
    expect(deckBoxFormat('constructed')).toBe('Timeless')
  })
})

describe('deck box start', () => {
  function started(
    config: Parameters<ReturnType<typeof createGameSetupStarter>>[0],
    player: DeckDetail,
  ) {
    const starts: GreStartConfig[] = []
    expect(createGameSetupStarter({ start: (c) => starts.push(c) })(config, player, null)).toEqual({
      ok: true,
    })
    return starts
  }

  it('plays the checked list against a random ready-made deck of its type', () => {
    const deck = list([row('Mountain', 99)], [row('Krenko, Mob Boss', 1)])
    const player = readyMade('Krenko, Mob Boss', true)
    const opponents = [readyMade('A', true), readyMade('B', true)]
    const game = pastedDeckGame(deck, 'commander', player, opponents, () => 0.9)

    expect(game.player).toBe(player)
    expect(game.config).toEqual({
      gameType: 'commander',
      mode: 'play',
      deckList: '[Commander]\n1 Krenko, Mob Boss\n[Deck]\n99 Mountain',
      opponentMode: 'random',
      opponentDeckList: 'deck B',
    })
    expect(started(game.config, game.player)).toEqual([
      {
        seat1Deck: '[Commander]\n1 Krenko, Mob Boss\n[Deck]\n99 Mountain',
        seat2Deck: 'deck B',
        gameType: 'commander',
      },
    ])
  })

  it('plays a ready-made Constructed deck against a different one', () => {
    const decks = [readyMade('Green'), readyMade('Red'), readyMade('Blue')]
    const draws = [0.5, 0.5]
    const game = readyMadeGame(decks, () => draws.shift()!)

    expect(game.player.name).toBe('Red')
    expect(game.config).toEqual({
      gameType: 'constructed',
      mode: 'play',
      opponentMode: 'random',
      opponentDeckList: 'deck Blue',
    })
    expect(started(game.config, game.player)).toEqual([
      expect.objectContaining({ deckId: 'precon:Red', seat2Deck: 'deck Blue' }),
    ])
  })
})
