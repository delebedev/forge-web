import {
  type Action,
  ActionType,
  ClientMessageType,
  FailureReason,
  type GREToClientMessage,
  ZoneType,
} from '@engine/generated/gre'
import {
  objectName,
  offersShownFace,
  presentationObject,
  type GreTables,
} from '@engine/state/gre-tables'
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

/** Mana abilities are offered, but none on a permanent the board can mark (a Spirit Guide in hand). */
export function otherManaNotice(cardName: string): string {
  return `Use a card that makes mana, then choose ${cardName} again.`
}

/** The engine offered no mana ability, so no tapping helps. */
export function noManaNotice(cardName: string): string {
  return `You can't pay for ${cardName} right now.`
}

/** Mana sources cannot be tapped while the casting choice is open, so this asks for another answer. */
export const UNPAYABLE_MANA_CHOICE_NOTICE =
  "Couldn't pay with those choices. Choose another way to pay."

/**
 * The engine refused the player's answer as not allowed and asks the same question again.
 * The refusal names no part of the answer, so neither does the notice.
 */
export const REFUSED_ANSWER_NOTICE = "Your last answer wasn't accepted. Choose again."

/** The actions the engine offers now, and the objects they refer to. */
export type Offer = { actions: readonly Action[]; tables: GreTables }

export type ActionNotice = {
  text: string
  /** Set when the text asks the player to tap the sources the engine offers mana abilities for. */
  tapFor?: string
}

/**
 * Player-facing text for an `IllegalRequest`, or null when the rejection
 * needs no explanation. An answer refused as not allowed is asked again, and
 * without a notice the re-sent request looks like a fresh one. An unpaid cost of a chosen priority action, or of the
 * answers to a cast's mana choices, leaves the player looking at the same
 * choices with no visible change. After a refused payment the engine offers
 * again the window the action was chosen from, so its battlefield mana sources
 * tell whether the board can mark a source to tap.
 */
export function actionNoticeFor(
  message: GREToClientMessage,
  offer: Offer,
  cardMeta: ReadonlyMap<number, CardMeta>,
): ActionNotice | null {
  const rejection = message.illegalRequestMessage
  if (rejection?.reason === FailureReason.InvalidOptionSelection) {
    return { text: REFUSED_ANSWER_NOTICE }
  }
  if (rejection?.reason !== FailureReason.UnpayableCost) {
    return null
  }
  const invalid = rejection.invalidMessage
  switch (invalid?.type) {
    case ClientMessageType.PerformActionResp: {
      const refused = invalid.performActionResp?.actions?.[0]
      const object = offer.tables.objects.get(refused?.instanceId ?? 0)
      const name =
        (refused && object && offersShownFace(refused, object, offer.tables)
          ? objectName(presentationObject(object, offer.tables), cardMeta)
          : cardMeta.get(refused?.grpId ?? 0)?.name) || 'it'
      if (battlefieldManaSources(offer).length > 0) {
        return { text: unpayableCostNotice(name), tapFor: name }
      }
      return offer.actions.some((action) => action.actionType === ActionType.ActivateMana)
        ? { text: otherManaNotice(name) }
        : { text: noManaNotice(name) }
    }
    // The server asks the same mana choices again after refusing them.
    case ClientMessageType.CastingTimeOptionsResp:
      return { text: UNPAYABLE_MANA_CHOICE_NOTICE }
    default:
      return null
  }
}

/**
 * Permanents the engine currently offers a mana ability for, in offer order. Only these can be
 * marked on the board; a mana ability offered from another zone (a hand card) is left out.
 */
export function battlefieldManaSources({ actions, tables }: Offer): number[] {
  const onBattlefield = (id: number) =>
    tables.zones.get(tables.objects.get(id)?.zoneId ?? 0)?.type === ZoneType.Battlefield
  const ids = actions.flatMap((action) =>
    action.actionType === ActionType.ActivateMana &&
    action.instanceId &&
    onBattlefield(action.instanceId)
      ? [action.instanceId]
      : [],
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

  /** The notice for `turnNumber`, and the sources it asks to tap among those offered now. */
  view(
    turnNumber: number,
    offer: Offer,
  ): { actionNotice: string | null; manaSourceHints: number[] } {
    const notice = this.notice?.turnNumber === turnNumber ? this.notice : null
    if (notice?.tapFor == null) {
      return { actionNotice: notice?.text ?? null, manaSourceHints: [] }
    }
    const manaSources = battlefieldManaSources(offer)
    return {
      actionNotice: manaSources.length > 0 ? notice.text : chooseAgainNotice(notice.tapFor),
      manaSourceHints: manaSources,
    }
  }
}

/** The player chose an action from a window the engine has since replaced. */
export const STALE_ACTION_NOTICE = 'That play is no longer available.'

/** The engine no longer offers the action the player chose; the board already says so. */
export class StaleActionError extends Error {
  readonly notice = STALE_ACTION_NOTICE
  constructor(label: string) {
    super(`Action is no longer legal: ${label}`)
  }
}
