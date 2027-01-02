import { GameStage, GREMessageType, type GREToClientMessage } from '@engine/generated/gre'

/** GRE message types that request a player decision. */
export const DECISION_REQUEST_TYPES = new Set([
  2, 11, 15, 17, 22, 26, 28, 30, 34, 36, 42, 44, 45, 46,
])

/** Every request the player must answer: a saved game can stand at it, and a wait ends with it. */
export const ANSWERED_REQUEST_TYPES = new Set<number>([
  ...DECISION_REQUEST_TYPES,
  GREMessageType.SelectReplacementReq,
  GREMessageType.NumericInputReq,
  GREMessageType.SearchFromGroupsReq,
  GREMessageType.StringInputReq,
])

export function isReplayDecision({
  type,
  msgId,
  actionsAvailableReq,
}: GREToClientMessage): boolean {
  return !!(
    msgId &&
    ANSWERED_REQUEST_TYPES.has(type ?? 0) &&
    (type !== GREMessageType.ActionsAvailableReq || actionsAvailableReq?.actions?.length)
  )
}

export function isReplayEnd(message: GREToClientMessage): boolean {
  return (
    message.type === GREMessageType.IntermissionReq ||
    message.gameStateMessage?.gameInfo?.stage === GameStage.GameOver
  )
}
