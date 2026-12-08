import {
  ActionType,
  ClientMessageType,
  FailureReason,
  type GREToClientMessage,
} from '@engine/generated/gre'

/** `ActionType.ActivateMana` and `ActionType.FloatMana` are how the player pays by hand. */
const MANA_ACTION_TYPES = new Set<number>([ActionType.ActivateMana, ActionType.FloatMana])

export const UNPAYABLE_COST_NOTICE =
  "Couldn't pay that automatically. Tap your mana sources, then try again."

/**
 * Player-facing text for an `IllegalRequest`, or null when the rejection
 * needs no explanation. Only an unpaid cost of a chosen priority action leaves
 * the player looking at the same choices with no visible change.
 */
export function actionNoticeFor(message: GREToClientMessage): string | null {
  const rejection = message.illegalRequestMessage
  if (rejection?.reason !== FailureReason.UnpayableCost) {
    return null
  }
  // The rejected message chose a priority action.
  return rejection.invalidMessage?.type === ClientMessageType.PerformActionResp
    ? UNPAYABLE_COST_NOTICE
    : null
}

/** Tapping a mana source follows the notice's advice, so it keeps the notice up. */
export function clearsActionNotice(actionType: number): boolean {
  return !MANA_ACTION_TYPES.has(actionType)
}
