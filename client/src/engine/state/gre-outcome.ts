import { outcomeDetail, outcomeTitle, type ViewerResult } from './gre-labels'
import { annotationDetail, annotationHasType, annotationVisibleToViewer } from './gre-records'
import type { SeatMarker } from './seat-state'
import {
  AnnotationType,
  MatchScope,
  PlayerStatus,
  ResultReason,
  ResultType,
  type GameStateMessage,
  type IntermissionReq,
  type ResultSpec,
} from '../generated/gre'

export const LossReason = {
  Poison: 'SBA_Poison',
  DrawFromEmptyLibrary: 'SBA_DrawFromEmptyLib',
} as const

export type SeatLossReasons = Readonly<Partial<Record<number, string | number>>>

export type GameOutcome = {
  resultType: number
  reason: number
  winningTeamId: number
  viewerTeamId: number
  viewerResult: ViewerResult
  title: string
  detail: string
}

/** An elimination belongs to its seat for the rest of this game. */
export function foldLossReasons(
  previous: SeatLossReasons,
  gsm: GameStateMessage,
  viewerSeatId: number,
): SeatLossReasons {
  let next: Partial<Record<number, string | number>> | undefined
  for (const row of [...(gsm.annotations ?? []), ...(gsm.persistentAnnotations ?? [])]) {
    if (
      !annotationHasType(row, AnnotationType.LossOfGame) ||
      !annotationVisibleToViewer(row, viewerSeatId)
    ) {
      continue
    }
    const detail = annotationDetail(row, 'reason')
    const reason = detail?.valueString?.[0] || detail?.valueInt32?.[0] || detail?.valueUint32?.[0]
    if (!reason) {
      continue
    }
    for (const seat of row.affectedIds ?? []) {
      if (seat > 0 && (next ?? previous)[seat] !== reason) {
        next ??= { ...previous }
        next[seat] = reason
      }
    }
  }
  return next ?? previous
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
