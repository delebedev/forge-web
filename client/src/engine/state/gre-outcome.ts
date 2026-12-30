import { outcomeDetail, outcomeTitle, type ViewerResult } from './gre-labels'
import type { SeatMarker } from './seat-state'
import {
  MatchScope,
  PlayerStatus,
  ResultReason,
  ResultType,
  type IntermissionReq,
  type ResultSpec,
} from '../generated/gre'

export type GameOutcome = {
  resultType: number
  reason: number
  winningTeamId: number
  viewerTeamId: number
  viewerResult: ViewerResult
  title: string
  detail: string
}

export function reachedLimit(
  marker: SeatMarker,
): marker is SeatMarker & { value: number; threshold: number } {
  return (
    marker.kind === 'commanderDamage' &&
    !marker.unknown &&
    marker.value != null &&
    marker.threshold != null &&
    marker.value >= marker.threshold
  )
}

/** Only a known total can explain a generic loss. */
export function finalBoardDetail(outcome: GameOutcome, markers: readonly SeatMarker[] = []) {
  if (outcome.viewerResult === 'loss' && outcome.reason === ResultReason.Game) {
    const marker = markers.find(reachedLimit)
    if (marker) {
      return `${marker.name} reached the limit of ${marker.threshold}.`
    }
  }
  return outcome.detail
}

/** The result at a table of several, where "Defeat" alone would not say who won. */
export function tableResult(
  outcome: Pick<GameOutcome, 'viewerResult' | 'title'>,
  winner: string | undefined,
): { title: string; detail: string } {
  const { viewerResult } = outcome
  const title =
    viewerResult === 'unknown' ? (winner ? `${winner} wins` : 'Game over') : outcome.title
  return {
    title,
    detail:
      viewerResult === 'win'
        ? 'You won the game.'
        : viewerResult === 'draw'
          ? 'Nobody won the game.'
          : winner
            ? `${winner} won the game.`
            : viewerResult === 'loss'
              ? // The last person is out, and the game ends with several computers left.
                'The computers won the game.'
              : 'The game has ended.',
  }
}

export function outcomeFromIntermission(
  intermission: IntermissionReq | undefined,
  viewerTeamId: number,
  viewerStatus?: PlayerStatus,
): GameOutcome | null {
  const result = intermission?.result
  return result ? outcomeFromResult(result, viewerTeamId, viewerStatus) : null
}

export function outcomeFromResults(
  results: ResultSpec[] | undefined,
  viewerTeamId: number,
  viewerStatus?: PlayerStatus,
): GameOutcome | null {
  const result = results?.find((value) => value.scope === MatchScope.Match) ?? results?.[0]
  return result ? outcomeFromResult(result, viewerTeamId, viewerStatus) : null
}

function outcomeFromResult(
  result: ResultSpec,
  viewerTeamId: number,
  viewerStatus?: PlayerStatus,
): GameOutcome {
  const resultType = result.result ?? 0
  const reason = result.reason ?? 0
  const winningTeamId = result.winningTeamId ?? 0
  const viewerResult = viewerResultFor(resultType, winningTeamId, viewerTeamId, viewerStatus)
  const title = outcomeTitle(viewerResult, winningTeamId)
  const detail = outcomeDetail(viewerResult, winningTeamId, reason)
  return { resultType, reason, winningTeamId, viewerTeamId, viewerResult, title, detail }
}

function viewerResultFor(
  resultType: number,
  winningTeamId: number,
  viewerTeamId: number,
  viewerStatus?: PlayerStatus,
): ViewerResult {
  if (resultType === ResultType.Draw) {
    return 'draw'
  }
  if (
    resultType === ResultType.WinLoss &&
    !winningTeamId &&
    (viewerStatus === PlayerStatus.Removed || viewerStatus === PlayerStatus.PendingLoss)
  ) {
    return 'loss'
  }
  if (resultType !== ResultType.WinLoss || winningTeamId <= 0 || viewerTeamId <= 0) {
    return 'unknown'
  }
  return winningTeamId === viewerTeamId ? 'win' : 'loss'
}
