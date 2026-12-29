import {
  ActionType,
  type ManaPaymentOption,
  type ManaSelection,
  type Action,
} from '../generated/gre'
import { actionLabel, actionTypeUsesAbilityRail, castKeywordName } from './gre-action-label'
import { companionOffer, manaRequirementsText } from './gre-labels'
import {
  isRoom,
  objectIsPhasedOut,
  objectLabel,
  objectName,
  objectZoneType,
  offersShownFace,
  presentationGrpId,
  presentationObject,
} from './gre-tables'
import type { GreTables } from './gre-tables'
import { abilityCard, legalActionIdentityKey, legalActionKey } from './gre-view-types'
import type { CardMeta, LegalAction, LegalActionIdentity } from './gre-view-types'
import { manaColorLabel } from './gre-labels'

export function deriveLegalActions(
  actions: Action[],
  tables: GreTables,
  cardMeta: Map<number, CardMeta>,
): LegalAction[] {
  const availableActions = actions.filter(
    (action) => !objectIsPhasedOut(action.instanceId ?? 0, tables),
  )
  return availableActions.flatMap((action) => {
    const identity = legalActionIdentity(action, tables)
    const { actionType, instanceId, grpId, abilityGrpId, alternativeGrpId } = identity
    const zoneType = objectZoneType(instanceId, tables)
    const objectMeta = cardMeta.get(presentationGrpId(tables.objects.get(instanceId), tables))
    const roomFaceIndex =
      actionType === ActionType.CastLeftRoom ? 0 : actionType === ActionType.CastRightRoom ? 1 : -1
    const roomFaceGrpId =
      roomFaceIndex >= 0 && isRoom(objectMeta)
        ? objectMeta?.linkedFaceGrpIds?.[roomFaceIndex]
        : undefined
    const meta = cardMeta.get(roomFaceGrpId ?? tables.copyDefinitions?.get(instanceId) ?? grpId)
    const object = tables.objects.get(instanceId)
    const shownName =
      object && !roomFaceGrpId && offersShownFace(identity, object, tables)
        ? objectName(presentationObject(object, tables), cardMeta)
        : undefined
    const cardName =
      shownName ?? meta?.name ?? (instanceId > 0 ? objectLabel(instanceId, tables, cardMeta) : '')
    const manaCost = manaRequirementsText(action.manaCost)
    // 149 is the shared free-cast cost. The ability identifies which effect granted it.
    const castId =
      actionType === ActionType.Cast
        ? alternativeGrpId === 149 && abilityGrpId
          ? abilityGrpId
          : alternativeGrpId || abilityGrpId
        : 0
    const keywordId =
      castId > 0 ? castId : actionType === ActionType.SpecialTurnFaceUp ? alternativeGrpId : 0
    const keyword =
      keywordId > 0
        ? castKeywordName(
            keywordId,
            abilityCard(keywordId, meta, cardMeta)?.abilities?.[keywordId],
            meta,
          )
        : undefined
    const payWith = (action.autoTapSolution?.autoTapActions ?? [])
      .map((step) => step.instanceId ?? 0)
      .filter((id, index, ids) => id > 0 && ids.indexOf(id) === index)
    const view: LegalAction = {
      ...identity,
      zoneType,
      hasAlternativeCost:
        alternativeGrpId > 0 || actionTypeUsesAbilityRail(actionType, abilityGrpId),
      ...(castId > 0
        ? { alternativeKeyword: keyword?.toLowerCase().replaceAll(/[- ]/g, '_') ?? 'unknown' }
        : {}),
      cardName,
      shouldStop: action.shouldStop === true,
      ...(manaCost ? { manaCost } : {}),
      ...(payWith.length > 0 ? { payWith } : {}),
      label: companionOffer(identity)
        ? `Put ${cardName} into hand`
        : actionLabel(
            actionType,
            cardName,
            alternativeGrpId,
            zoneType,
            abilityCard(abilityGrpId, meta, cardMeta)?.abilities?.[abilityGrpId]?.text,
            keyword,
            manaCost,
          ),
    }
    const colors = manaActionColors(action)
    return colors.length > 1
      ? colors.map((manaColor) => ({
          ...view,
          manaColor,
          label: `${view.label} (${manaColorLabel(manaColor)})`,
        }))
      : [
          colors.length === 1
            ? { ...view, label: `${view.label} (${manaColorLabel(colors[0]!)})` }
            : view,
        ]
  })
}

function manaOptionColor(option: ManaPaymentOption, instanceId: number): number | null {
  const colors: number[] = (option.mana ?? []).map((entry) =>
    !entry.srcInstanceId || entry.srcInstanceId === instanceId ? (entry.color ?? 0) : 0,
  )
  return colors.length > 0 && colors[0]! > 0 && colors.every((color) => color === colors[0])
    ? colors[0]!
    : null
}

/** The colours a mana action can make one of; empty when it makes several at once. */
export function manaActionColors(action: Action): number[] {
  if (action.actionType !== ActionType.ActivateMana) {
    return []
  }
  const selections = action.manaSelections ?? []
  if (selections.length !== 1 || selections[0]!.selectionCount !== 1) {
    return []
  }
  const selectedColors: number[] = (selections[0]!.options ?? []).map(
    (option) => option.selectedColor ?? 0,
  )
  // Preserve simultaneous outputs instead of turning their components into alternatives.
  const colors: number[] = []
  for (const option of action.manaPaymentOptions ?? []) {
    const color = manaOptionColor(option, action.instanceId ?? 0)
    if (color === null || !selectedColors.includes(color)) {
      return []
    }
    if (!colors.includes(color)) {
      colors.push(color)
    }
  }
  return colors
}

export function selectManaAction(action: Action, manaColor?: number): Action | null {
  const colors = manaActionColors(action)
  if (manaColor === undefined) {
    return colors.length > 1 ? null : action
  }
  if (!colors.includes(manaColor)) {
    return null
  }
  return {
    ...action,
    manaPaymentOptions: (action.manaPaymentOptions ?? []).filter(
      (option) => manaOptionColor(option, action.instanceId ?? 0) === manaColor,
    ),
    manaSelections: (action.manaSelections ?? []).map((selection): ManaSelection => ({
      ...selection,
      options: (selection.options ?? []).filter((option) => option.selectedColor === manaColor),
    })),
  }
}

export function legalActionIdentity(action: Action, tables: GreTables): LegalActionIdentity {
  const instanceId = action.instanceId ?? 0
  return {
    actionType: action.actionType ?? 0,
    instanceId,
    grpId: action.grpId ?? (instanceId > 0 ? (tables.objects.get(instanceId)?.grpId ?? 0) : 0),
    facetId: action.facetId ?? 0,
    abilityGrpId: action.abilityGrpId ?? 0,
    uniqueAbilityId: action.uniqueAbilityId ?? 0,
    sourceId: action.sourceId ?? 0,
    alternativeGrpId: action.alternativeGrpId ?? 0,
    alternativeSourceZcid: action.alternativeSourceZcid ?? 0,
  }
}

export function matchesLegalAction(action: Action, view: LegalAction, tables: GreTables): boolean {
  return (
    legalActionIdentityKey(legalActionIdentity(action, tables)) === legalActionIdentityKey(view)
  )
}

export function passAction(actions: Action[]): Action | undefined {
  return actions.find((a) => a.actionType === ActionType.Pass)
}

/**
 * The questions of a cast offered while an effect resolves, such as cascade or suspend's last
 * counter: "Cast it without paying its mana cost?" (1134), or the granting card's own wording
 * (7445, 8369, 13194). Passing declines the cast.
 */
const FREE_CAST_OFFER_PROMPTS = new Set([1134, 7445, 8369, 13194])

/**
 * The keys of the casts offered for free while an effect resolves, where passing gives them up.
 * Empty for an ordinary response window.
 */
export function freeCastOfferKeys(legalActions: LegalAction[], promptId: number): string[] {
  return FREE_CAST_OFFER_PROMPTS.has(promptId)
    ? legalActions
        .filter((a) => a.actionType === ActionType.Cast && !a.manaCost)
        .map(legalActionKey)
    : []
}
