import { outcomeDetail, outcomeTitle, type ViewerResult } from './gre-labels'
import { MatchScope, ResultType, type IntermissionReq, type ResultSpec } from '../generated/gre'

export type GameOutcome = {
  resultType: number
  reason: number
  winningTeamId: number
  viewerTeamId: number
  viewerResult: ViewerResult
  title: string
  detail: string
}

export function outcomeFromIntermission(
  intermission: IntermissionReq | undefined,
  viewerTeamId: number,
): GameOutcome | null {
  const result = intermission?.result
  return result ? outcomeFromResult(result, viewerTeamId) : null
}

export function outcomeFromResults(
  results: ResultSpec[] | undefined,
  viewerTeamId: number,
): GameOutcome | null {
  const result = results?.find((value) => value.scope === MatchScope.Match) ?? results?.[0]
  return result ? outcomeFromResult(result, viewerTeamId) : null
}

function outcomeFromResult(result: ResultSpec, viewerTeamId: number): GameOutcome {
  const resultType = result.result ?? 0
  const reason = result.reason ?? 0
  const winningTeamId = result.winningTeamId ?? 0
  const viewerResult = viewerResultFor(resultType, winningTeamId, viewerTeamId)
  const title = outcomeTitle(viewerResult, winningTeamId)
  const detail = outcomeDetail(viewerResult, winningTeamId, reason)
  return { resultType, reason, winningTeamId, viewerTeamId, viewerResult, title, detail }
}

function viewerResultFor(
  resultType: number,
  winningTeamId: number,
  viewerTeamId: number,
): ViewerResult {
  if (resultType === ResultType.Draw) {
    return 'draw'
  }
  if (resultType !== ResultType.WinLoss || winningTeamId <= 0 || viewerTeamId <= 0) {
    return 'unknown'
  }
  return winningTeamId === viewerTeamId ? 'win' : 'loss'
}
