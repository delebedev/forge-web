import { isRecord } from '@engine/state/gre-state'
import type { ProtoObject } from '@engine/wire/gre-proto'

/** `FailureReason.UnpayableCost`: the chosen action was rolled back because its cost was not paid. */
const UNPAYABLE_COST = 18

export const UNPAYABLE_COST_NOTICE =
  "Couldn't pay that automatically. Tap your mana sources, then try again."

/**
 * Player-facing text for an `IllegalRequest`, or null when the rejection
 * needs no explanation. Only an unpaid cost leaves the player looking at the
 * same choices with no visible change.
 */
export function actionNoticeFor(message: ProtoObject): string | null {
  const rejection = message['illegalRequestMessage']
  return isRecord(rejection) && rejection['reason'] === UNPAYABLE_COST
    ? UNPAYABLE_COST_NOTICE
    : null
}
