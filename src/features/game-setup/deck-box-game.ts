/**
 * The deck box's rules: which game a pasted list plays, and the game a pasted or
 * ready-made deck starts against a random ready-made opponent.
 */

import type { DeckDetail, ParseDecklistResponse } from '@shared/api/contracts'
import { formatDecklist } from '@shared/cards/parse-decklist'
import type { DecklistFormat } from '@shared/cards/decklist-check'
import type { GameStartConfig } from './GameSetup'

const COMMANDER_DECK_SIZE = 100

/**
 * A command zone makes a Commander game. Without one, exactly 100 cards could be either,
 * so the player chooses; anything else is a Constructed game.
 */
export function deckBoxGameType(
  deck: ParseDecklistResponse,
): 'commander' | 'constructed' | 'choose' {
  if (deck.commandZone.length) {
    return 'commander'
  }
  const cards = deck.mainboard.reduce((total, card) => total + card.quantity, 0)
  return cards === COMMANDER_DECK_SIZE ? 'choose' : 'constructed'
}

/** The size and commander rules a game type checks the list against. */
export function deckBoxFormat(gameType: 'commander' | 'constructed'): DecklistFormat {
  return gameType === 'commander' ? 'Commander' : 'Timeless'
}

/** The remembered name of a pasted deck: its commanders, or a plain label. */
export function pastedDeckName(deck: ParseDecklistResponse): string {
  return deck.commandZone.map(({ card }) => card.name).join(' / ') || 'Pasted deck'
}

export interface DeckBoxGame {
  config: GameStartConfig
  /** The deck remembered as the player's setup deck. */
  player: DeckDetail
}

/** The checked list against a random ready-made deck of its type. */
export function pastedDeckGame(
  deck: ParseDecklistResponse,
  gameType: 'commander' | 'constructed',
  player: DeckDetail,
  opponents: readonly DeckDetail[],
  random: () => number,
): DeckBoxGame {
  return {
    config: {
      gameType,
      mode: 'play',
      deckList: formatDecklist(deck),
      opponentMode: 'random',
      opponentDeckList: pick(opponents, random).content!,
    },
    player,
  }
}

/** A random ready-made Constructed deck against a different one. */
export function readyMadeGame(decks: readonly DeckDetail[], random: () => number): DeckBoxGame {
  const player = pick(decks, random)
  const others = decks.filter((deck) => deck !== player)
  return {
    config: {
      gameType: 'constructed',
      mode: 'play',
      opponentMode: 'random',
      opponentDeckList: pick(others.length ? others : decks, random).content!,
    },
    player,
  }
}

function pick<T>(items: readonly T[], random: () => number): T {
  return items[Math.floor(random() * items.length)]!
}
