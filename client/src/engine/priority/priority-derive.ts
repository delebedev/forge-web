import type { BoardSnapshot } from '@engine/runtime/snapshot'

export function viewerHasPriorityOf(board: BoardSnapshot): boolean {
  return board.canPass && board.prioritySeatId === board.viewerSeatId
}

export function hasPlayOf(
  board: Pick<BoardSnapshot, 'legalActions' | 'nonHandActionCards'>,
): boolean {
  return board.legalActions.some((action) => action.shouldStop)
}

/** Holding priority with the stack live and a play available = a response window. */
export function canRespondOf(board: BoardSnapshot): boolean {
  return viewerHasPriorityOf(board) && board.stack.length > 0 && hasPlayOf(board)
}
