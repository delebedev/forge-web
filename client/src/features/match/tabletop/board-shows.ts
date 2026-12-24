import type { Playmat } from '@features/match/board/board-view'

/** What a board shows. A match shows all of it; another place lists only its differences. */
export type BoardShows = {
  /** What the players are called: "You" and "Opponent", or each by their commander. */
  players: 'you' | 'commanders'
  /** Whose turn it is, in words. */
  turn: boolean
  log: boolean
  menu: boolean
  shortcuts: boolean
  recentPlays: boolean
  hand: boolean
  /** The words and buttons of the decision beside the hand. */
  prompt: boolean
  /** Cards, names and piles open, take focus and answer keys. Without it the table is only looked at and read. */
  controls: boolean
  /** The mat under the cards, whatever this browser saved. Without one it is the saved mat. */
  playmat?: Playmat
}

export const MATCH_BOARD: BoardShows = {
  players: 'you',
  turn: true,
  log: true,
  menu: true,
  shortcuts: true,
  recentPlays: true,
  hand: true,
  prompt: true,
  controls: true,
}

/** The names of the hidden parts, for board-shows.css. */
export function hiddenParts(shows: BoardShows): string | undefined {
  return (
    Object.entries(shows)
      .flatMap(([part, shown]) => (shown === false ? part : []))
      .join(' ') || undefined
  )
}
