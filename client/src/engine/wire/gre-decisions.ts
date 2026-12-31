import { GREMessageType } from '@engine/generated/gre'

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
