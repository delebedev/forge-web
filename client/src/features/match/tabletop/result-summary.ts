import { ResultReason, ResultType } from '@engine/generated/gre'
import type { BoardSnapshot } from '@engine/runtime/snapshot'
import {
  finalBoardDetail,
  LossReason,
  reachedLimit,
  type GameOutcome,
} from '@engine/state/gre-outcome'
import { commanderDamageFrom } from '@engine/state/seat-state'
import { commanderNames, teammate, winnerName, type PlayerNames } from './player-names'

type DamageTotal = { seat: number; name: string; damage: number; limit: number }
type Summary = { title: string; detail?: string; lossDetail?: string; totals?: DamageTotal[] }

/** Presentation only: leaving a solo game does not supply a GRE result or winning team. */
export const leftOutcome: GameOutcome = {
  title: 'Defeat',
  detail: 'You conceded.',
  viewerResult: 'loss',
  reason: ResultReason.Concede,
  resultType: ResultType.WinLoss,
  winningTeamId: 0,
  viewerTeamId: 0,
}

function seatLossDetail(board: BoardSnapshot, outcome: GameOutcome, names: PlayerNames) {
  const { lossReasons } = board
  if (!lossReasons || outcome.reason !== ResultReason.Game) {
    return
  }
  const seats =
    outcome.viewerResult === 'loss'
      ? [board.viewerSeatId]
      : (board.seatBoards?.flatMap(({ player }) =>
          player.isViewer || player.teamId === outcome.viewerTeamId ? [] : [player.seatId],
        ) ?? [board.opponentSeatId])
  return seats
    .flatMap((seat) => {
      const you = seat === board.viewerSeatId
      const name = you
        ? 'You'
        : (names.get(seat) ?? (board.seatBoards ? `Seat ${seat}` : 'Your opponent'))
      switch (lossReasons[seat]) {
        case LossReason.Poison:
          return [`${name} lost to poison.`]
        case LossReason.DrawFromEmptyLibrary:
          return [`${name} lost after trying to draw from an empty library.`]
        default:
          return []
      }
    })
    .join(' ')
}

// A total describes damage, not the cause or order of eliminations. Never combine partners.
function commanderFinish(board: BoardSnapshot, names: PlayerNames) {
  const opponents =
    board.seatBoards?.map((s) => s.player).filter((p) => !p.isViewer) ??
    (board.opponent ? [board.opponent] : [])
  const first = opponents[0]?.markers?.find(
    (m) => reachedLimit(m) && commanderDamageFrom(m, board.viewerSeatId),
  )
  if (!first) {
    return
  }
  const totals: DamageTotal[] = []
  for (const player of opponents) {
    const marker = player.markers?.find((m) => m.key === first.key)
    if (!marker || !reachedLimit(marker)) {
      return
    }
    totals.push({
      seat: player.seatId,
      name:
        names.get(player.seatId) ?? (opponents.length === 1 ? 'Opponent' : 'Seat ' + player.seatId),
      damage: marker.value,
      limit: marker.threshold,
    })
  }
  const who = first.label === 'Commander' ? 'Your commander' : first.label
  const detail =
    totals.length === 1
      ? `${who} dealt ${first.value} commander damage.`
      : `${who} dealt at least ${first.threshold} commander damage to each opponent.`
  return { detail, totals }
}

export function resultSummary(
  board: BoardSnapshot,
  outcome: GameOutcome,
  names?: PlayerNames,
): Summary {
  const { title, reason, viewerResult } = outcome
  // In a solo game the last opponent may still be playing when the viewer leaves.
  if (
    outcome === leftOutcome ||
    (!names && reason === ResultReason.Concede && viewerResult === 'loss')
  ) {
    return { title, detail: leftOutcome.detail }
  }
  const labels = names ?? commanderNames(board)
  const table = board.seatBoards
  const winner = table && winnerName(board, outcome, labels)
  if (reason === ResultReason.Concede && teammate(board) && viewerResult === 'win') {
    return { title, detail: 'The opposing team conceded.' }
  }
  if (viewerResult === 'unknown') {
    return { title: winner ? `${winner} wins` : table ? 'Game over' : title }
  }
  if (viewerResult === 'draw') {
    return { title, detail: reason === ResultReason.Loop ? 'The game ended in a loop.' : undefined }
  }
  const lossDetail = seatLossDetail(board, outcome, labels)
  if (lossDetail) {
    return {
      title,
      detail: winner ? `${winner} won the game. ${lossDetail}` : lossDetail,
      lossDetail,
    }
  }
  const won = viewerResult === 'win'
  if (winner) {
    return { title, detail: `${winner} won the game.` }
  }
  const fallback = !won && table ? { title, detail: 'The computers won the game.' } : { title }
  // At a private table the last player out may have lost for a different reason.
  if (!won && table && names) {
    return fallback
  }
  if (reason === ResultReason.Concede) {
    return {
      title,
      detail: won
        ? table
          ? 'Your last opponent conceded.'
          : 'Your opponent conceded.'
        : leftOutcome.detail,
    }
  }
  if (reason === ResultReason.Timeout) {
    return { title, detail: won ? 'Your opponent ran out of time.' : 'You ran out of time.' }
  }
  if (reason !== ResultReason.Game) {
    return fallback
  }
  if (won) {
    const finish = commanderFinish(board, labels)
    if (finish) {
      return { title, ...finish }
    }
    if (board.viewer.lifeTotal === 1) {
      return { title, detail: 'You won with 1 life left.' }
    }
    if (!table && board.opponent && board.opponent.lifeTotal <= 0) {
      return { title, detail: `Your opponent finished at ${board.opponent.lifeTotal} life.` }
    }
  } else {
    const detail = finalBoardDetail(outcome, board.viewer.markers)
    if (detail !== outcome.detail) {
      return { title, detail }
    }
    if (names?.get(board.opponentSeatId)) {
      return { title, detail: `${names.get(board.opponentSeatId)} won the game.` }
    }
  }
  return fallback
}
