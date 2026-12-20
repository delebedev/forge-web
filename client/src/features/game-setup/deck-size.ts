import type { DeckDetail } from '@shared/api/contracts'

type SizedDeck = { cardCount: number; hasCommander?: boolean }

/**
 * Why a deck cannot start a game at its current size, in player copy, or null when it can.
 * A Commander deck needs exactly 100 cards including its commander; any other deck needs
 * at least 60 main-deck cards.
 */
export function deckSizeProblem({ cardCount, hasCommander }: SizedDeck): string | null {
  if (hasCommander) {
    if (cardCount === 100) {
      return null
    }
    return cardCount > 100 ? `${cardCount} cards · needs exactly 100` : `${cardCount}/100 cards`
  }
  return cardCount >= 60 ? null : `${cardCount}/60 cards`
}

/** The size rule for a complete deck, counted the way the library summary counts it. */
export function deckDetailSizeProblem(deck: DeckDetail): string | null {
  return deckSizeProblem({ cardCount: deck.stats.totalCards, hasCommander: deck.hasCommander })
}

/** Splits decks into ones that can start a game and ones listed with their size problem. */
export function partitionByDeckSize<T extends SizedDeck>(
  decks: readonly T[],
): { playable: T[]; unplayable: { deck: T; problem: string }[] } {
  const playable: T[] = []
  const unplayable: { deck: T; problem: string }[] = []
  for (const deck of decks) {
    const problem = deckSizeProblem(deck)
    if (problem) {
      unplayable.push({ deck, problem })
    } else {
      playable.push(deck)
    }
  }
  return { playable, unplayable }
}

/** The message shown when a chosen deck cannot start a game at its current size. */
export function deckSizeError(deck: DeckDetail): string | null {
  const problem = deckDetailSizeProblem(deck)
  return problem ? `${deck.name} can’t be played yet: ${problem}. Finish it in Decks.` : null
}
