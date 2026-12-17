import {
  type Action,
  ActionType,
  ClientMessageType,
  FailureReason,
  type GREToClientMessage,
} from '@engine/generated/gre'
import type { CardMeta } from '@engine/state/gre-view-types'

/** `ActionType.ActivateMana` and `ActionType.FloatMana` are how the player pays by hand. */
const MANA_ACTION_TYPES = new Set<number>([ActionType.ActivateMana, ActionType.FloatMana])

/** The engine offered mana abilities: tapping those sources by hand can pay. */
export function unpayableCostNotice(cardName: string): string {
  return `Tap the highlighted cards for mana, then choose ${cardName} again.`
}

/** Every offered source has been tapped; what is left is choosing the card again. */
export function chooseAgainNotice(cardName: string): string {
  return `Choose ${cardName} again.`
}

/** The engine offered no mana ability, so no tapping helps. */
export function noManaNotice(cardName: string): string {
  return `You can't pay for ${cardName} right now.`
}

/** Mana sources cannot be tapped while the casting choice is open, so this asks for another answer. */
export const UNPAYABLE_MANA_CHOICE_NOTICE =
  "Couldn't pay with those choices. Choose another way to pay."

export type ActionNotice = {
  text: string
  /** Set when the text asks the player to tap the sources the engine offers mana abilities for. */
  tapFor?: string
}

/**
 * Player-facing text for an `IllegalRequest`, or null when the rejection
 * needs no explanation. An unpaid cost of a chosen priority action, or of the
 * answers to a cast's mana choices, leaves the player looking at the same
 * choices with no visible change. After a refused payment the engine offers
 * again the window the action was chosen from, so `offered` tells whether any
 * source can still be tapped by hand.
 */
export function actionNoticeFor(
  message: GREToClientMessage,
  offered: readonly Action[] = [],
  cardMeta: ReadonlyMap<number, Pick<CardMeta, 'name'>> = new Map(),
): ActionNotice | null {
  const rejection = message.illegalRequestMessage
  if (rejection?.reason !== FailureReason.UnpayableCost) {
    return null
  }
  const invalid = rejection.invalidMessage
  switch (invalid?.type) {
    case ClientMessageType.PerformActionResp: {
      const refused = invalid.performActionResp?.actions?.[0]
      const name = cardMeta.get(refused?.grpId ?? 0)?.name || 'it'
      return manaSourceIds(offered).length > 0
        ? { text: unpayableCostNotice(name), tapFor: name }
        : { text: noManaNotice(name) }
    }
    // The server asks the same mana choices again after refusing them.
    case ClientMessageType.CastingTimeOptionsResp:
      return { text: UNPAYABLE_MANA_CHOICE_NOTICE }
    default:
      return null
  }
}

/** Objects the engine currently offers a mana ability for, in offer order. */
export function manaSourceIds(offered: readonly Action[]): number[] {
  const ids = offered.flatMap((action) =>
    action.actionType === ActionType.ActivateMana && action.instanceId ? [action.instanceId] : [],
  )
  return [...new Set(ids)]
}

/** Why the player's last action came back unchanged; shown until the player acts or the turn ends. */
export class ActionNotices {
  private notice: (ActionNotice & { turnNumber: number }) | null = null

  show(notice: ActionNotice, turnNumber: number): void {
    this.notice = { ...notice, turnNumber }
  }

  clear(): void {
    this.notice = null
  }

  /** Tapping a mana source follows the notice's advice, so it keeps the notice up. */
  afterAction(actionType: number): void {
    if (!MANA_ACTION_TYPES.has(actionType)) {
      this.notice = null
    }
  }

  /** The notice for `turnNumber`, and the sources it asks to tap among those `offered` now. */
  view(
    turnNumber: number,
    offered: readonly Action[],
  ): { actionNotice: string | null; manaSourceHints: number[] } {
    const notice = this.notice?.turnNumber === turnNumber ? this.notice : null
    if (notice?.tapFor == null) {
      return { actionNotice: notice?.text ?? null, manaSourceHints: [] }
    }
    const manaSourceHints = manaSourceIds(offered)
    return {
      actionNotice: manaSourceHints.length > 0 ? notice.text : chooseAgainNotice(notice.tapFor),
      manaSourceHints,
    }
  }
}
