import type { BoardSnapshot } from '@engine/runtime/snapshot'
import type { TablePeople } from '@features/match/people'
import {
  awayNotice,
  remaining,
  teammate,
  type PlayerNames,
} from '@features/match/tabletop/player-names'
import {
  thinkingInputOf,
  useOpponentThinking,
  type ThinkingTable,
} from '@features/match/board/opponent-thinking'
import styles from './TableNotices.module.css'

/**
 * Who a quiet board says is thinking. It never says who has to act, so only the last other player in the game can
 * be named.
 */
export function thinkingTable(board: BoardSnapshot, names: PlayerNames | undefined): ThinkingTable {
  if (teammate(board)) {
    return { name: 'Another player' }
  }
  if (!names) {
    return board.seatBoards ? 'pod' : 'duel'
  }
  const left = remaining(board)
  const name = left.length === 1 ? names.get(left[0]!) : undefined
  return name ? { name } : board.seatBoards ? 'pod' : 'duel'
}

/** What the player waits for, and at a private table that they are out or that somebody is away. */
export function TableNotices({
  board,
  live,
  people,
  names,
  opening,
}: {
  board: BoardSnapshot
  live: boolean
  people: TablePeople | null
  names: PlayerNames | undefined
  /** The opening-hand panel already says what the player waits for. */
  opening: boolean
}) {
  const thinking = useOpponentThinking(
    thinkingInputOf(board, live && !opening),
    thinkingTable(board, names),
  )
  const playing = live && !!people && !board.gameOver && !board.outcome
  const away = playing ? awayNotice(board, people) : null
  const out = playing && board.viewer.eliminated
  const waiting = away ?? thinking
  if (!out && !waiting) {
    return null
  }
  return (
    <div className={styles.notices} data-table-notices="">
      {out && (
        <div role="status" className={styles.notice}>
          You’re out. You can watch until the game ends.
        </div>
      )}
      {waiting && (
        <div role="status" className={styles.notice} data-away={!!away || undefined}>
          {waiting}
        </div>
      )}
    </div>
  )
}
