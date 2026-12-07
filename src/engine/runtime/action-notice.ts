import { isRecord } from '@engine/state/gre-records'
import type { ProtoObject } from '@engine/wire/gre-proto'

/** `FailureReason.UnpayableCost`: the chosen action was rolled back because its cost was not paid. */
const UNPAYABLE_COST = 18
/** `ClientMessageType.PerformActionResp_097b`: the rejected message chose a priority action. */
const PERFORM_ACTION_RESP = 15
/** `ActionType.ActivateMana` and `ActionType.FloatMana` are how the player pays by hand. */
const MANA_ACTION_TYPES = new Set([4, 17])

export const UNPAYABLE_COST_NOTICE =
  "Couldn't pay that automatically. Tap your mana sources, then try again."

/**
 * Player-facing text for an `IllegalRequest`, or null when the rejection
 * needs no explanation. Only an unpaid cost of a chosen priority action leaves
 * the player looking at the same choices with no visible change.
 */
export function actionNoticeFor(message: ProtoObject): string | null {
  const rejection = message['illegalRequestMessage']
  if (!isRecord(rejection) || rejection['reason'] !== UNPAYABLE_COST) {
    return null
  }
  const invalid = rejection['invalidMessage']
  return isRecord(invalid) && invalid['type'] === PERFORM_ACTION_RESP ? UNPAYABLE_COST_NOTICE : null
}

/** Tapping a mana source follows the notice's advice, so it keeps the notice up. */
export function clearsActionNotice(actionType: number): boolean {
  return !MANA_ACTION_TYPES.has(actionType)
}
