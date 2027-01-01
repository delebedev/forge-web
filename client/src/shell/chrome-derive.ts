import type { BoardSnapshot } from '@engine/runtime/snapshot'

export function statusTextOf(board: BoardSnapshot): string {
  return board.outcome?.title ?? (board.gameOver ? 'Game over' : board.status)
}

export function hasActiveMatchOf(board: BoardSnapshot): boolean {
  return board.currentMatchId !== ''
}

function stepOf(board: Pick<BoardSnapshot, 'stepName' | 'phaseName'>) {
  return board.stepName && board.stepName !== '-' ? board.stepName : board.phaseName
}

export function positionOf(board: Pick<BoardSnapshot, 'turnNumber' | 'stepName' | 'phaseName'>) {
  const step = stepOf(board)
  const label = board.turnNumber ? 'Turn ' + board.turnNumber + ' · ' + step : 'Opening hand'
  return { step, label }
}

export function phaseSummaryOf(board: BoardSnapshot): string {
  const phase = formatPhase(stepOf(board), board)
  const priority =
    board.prioritySeatId === board.viewerSeatId
      ? 'You'
      : board.prioritySeatId === board.opponentSeatId
        ? 'Opp'
        : ''
  return priority ? `${phase} · ${priority}` : phase
}

function formatPhase(value: string, board: BoardSnapshot): string {
  if (!value || value === '-') {
    return statusTextOf(board)
  }
  return value.replace(/([a-z])([0-9])/i, '$1 $2').replace(/([a-z])([A-Z])/g, '$1 $2')
}
