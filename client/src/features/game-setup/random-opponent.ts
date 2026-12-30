import type { DeckDetail } from '@shared/api/contracts'
import { previousConstructedOpponent } from '@shared/cards/previous-constructed-opponent'

/** The computer plays a named deck, a random deck, or a copy of the player's. */
export type DuelOpponent = 'random' | 'mirror' | DeckDetail

/** Saved and pasted decks, and the challenge decks themselves, use the stronger pool. */
export function needsChallengeOpponent(
  player: DeckDetail | null,
  starters: readonly DeckDetail[],
): boolean {
  return player !== null && !starters.some(({ id }) => id === player.id)
}

function randomOpponent<T extends { id: string }>(
  pool: readonly T[],
  previous: string | null,
  random = Math.random,
): T | undefined {
  const different = pool.filter(({ id }) => id !== previous)
  const choices = different.length ? different : pool
  return choices[Math.floor(random() * choices.length)]
}

export function randomConstructedOpponent(
  player: DeckDetail | null,
  starters: readonly DeckDetail[],
  challenges: readonly DeckDetail[],
  previous: string | null,
  random = Math.random,
): DeckDetail | undefined {
  const pool = needsChallengeOpponent(player, starters) ? challenges : starters
  return randomOpponent(pool, previous, random)
}

export function pickDuelOpponent(
  choice: DuelOpponent,
  player: DeckDetail | null,
  starters: readonly DeckDetail[],
  challenges?: readonly DeckDetail[],
): { opponent: DeckDetail | null; opponentPreconId?: string } {
  const opponent =
    choice === 'mirror'
      ? player
      : choice !== 'random'
        ? choice
        : ((challenges
            ? randomConstructedOpponent(player, starters, challenges, previousConstructedOpponent())
            : randomOpponent(starters, null)) ?? null)
  if (challenges && opponent && !opponent.userOwned && opponent.id.startsWith('precon:')) {
    return { opponent, opponentPreconId: opponent.id }
  }
  return { opponent }
}
