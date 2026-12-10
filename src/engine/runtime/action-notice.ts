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

/** Mana sources cannot be tapped while the casting choice is open, so this asks for another answer. */
export const UNPAYABLE_MANA_CHOICE_NOTICE =
  "Couldn't pay with those choices. Choose another way to pay."

/**
 * Player-facing text for an `IllegalRequest`, or null when the rejection
 * needs no explanation. An unpaid cost of a chosen priority action, or of the
 * answers to a cast's mana choices, leaves the player looking at the same
 * choices with no visible change.
 */
export function actionNoticeFor(message: GREToClientMessage): string | null {
  const rejection = message.illegalRequestMessage
  if (rejection?.reason !== FailureReason.UnpayableCost) {
    return null
  }
  switch (rejection.invalidMessage?.type) {
    case ClientMessageType.PerformActionResp:
      return UNPAYABLE_COST_NOTICE
    // The server asks the same mana choices again after refusing them.
    case ClientMessageType.CastingTimeOptionsResp:
      return UNPAYABLE_MANA_CHOICE_NOTICE
    default:
      return null
  }
}

/** Tapping a mana source follows the notice's advice, so it keeps the notice up. */
export function clearsActionNotice(actionType: number): boolean {
  return !MANA_ACTION_TYPES.has(actionType)
}
