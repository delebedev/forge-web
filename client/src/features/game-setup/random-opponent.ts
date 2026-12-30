import type { DeckDetail } from '@shared/api/contracts'
import { previousConstructedOpponent } from '@shared/cards/previous-constructed-opponent'

/** The computer plays a named deck, a random deck, or a copy of the player's. */
export type DuelOpponent = 'random' | 'mirror' | DeckDetail

export function randomOpponent<T extends { id: string }>(
  pool: readonly T[],
  previous: string | null,
  random = Math.random,
): T | undefined {
  const different = pool.filter(({ id }) => id !== previous)
  const choices = different.length ? different : pool
  return choices[Math.floor(random() * choices.length)]
}

export function pickDuelOpponent(
  choice: DuelOpponent,
  player: DeckDetail | null,
  decks: readonly DeckDetail[],
  constructed: boolean,
): { opponent: DeckDetail | null; opponentPreconId?: string } {
  const opponent =
    choice === 'mirror'
      ? player
      : choice !== 'random'
        ? choice
        : (randomOpponent(decks, constructed ? previousConstructedOpponent() : null) ?? null)
  if (constructed && opponent && !opponent.userOwned && opponent.id.startsWith('precon:')) {
    return { opponent, opponentPreconId: opponent.id }
  }
  return { opponent }
}
