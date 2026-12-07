import { ActionType } from '../generated/gre'
import { actionLabel, actionTypeUsesAbilityRail, isRoom } from './gre-card-view'
import { manaRequirementsText } from './gre-labels'
import { asArray, asNumber, isRecord } from './gre-records'
import { objectIsPhasedOut, objectLabel, objectZoneType } from './gre-tables'
import type { Action, GreTables } from './gre-tables'
import { abilityCard, legalActionIdentityKey } from './gre-view-types'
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
    const objectMeta = cardMeta.get(tables.objects.get(instanceId)?.grpId ?? 0)
    const roomFaceIndex =
      actionType === ActionType.CastLeftRoom ? 0 : actionType === ActionType.CastRightRoom ? 1 : -1
    const roomFaceGrpId =
      roomFaceIndex >= 0 && isRoom(objectMeta)
        ? objectMeta?.linkedFaceGrpIds?.[roomFaceIndex]
        : undefined
    const meta = cardMeta.get(roomFaceGrpId ?? grpId)
    const cardName = meta?.name ?? (instanceId > 0 ? objectLabel(instanceId, tables, cardMeta) : '')
    const manaCost = manaRequirementsText(action.manaCost)
    const view: LegalAction = {
      ...identity,
      zoneType,
      hasAlternativeCost:
        alternativeGrpId > 0 || actionTypeUsesAbilityRail(actionType, abilityGrpId),
      cardName,
      shouldStop: action.shouldStop === true,
      ...(manaCost ? { manaCost } : {}),
      label: actionLabel(
        actionType,
        cardName,
        abilityGrpId,
        alternativeGrpId,
        zoneType,
        abilityCard(abilityGrpId, meta, cardMeta)?.abilities?.[abilityGrpId]?.text,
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

function manaOptionColor(option: unknown, instanceId: number): number | null {
  const mana = asArray(isRecord(option) ? option['mana'] : null)
  const colors = mana.map((entry) =>
    isRecord(entry) &&
    (!asNumber(entry['srcInstanceId']) || asNumber(entry['srcInstanceId']) === instanceId)
      ? asNumber(entry['color'])
      : 0,
  )
  return colors.length > 0 && colors[0]! > 0 && colors.every((color) => color === colors[0])
    ? colors[0]!
    : null
}

function manaActionColors(action: Action): number[] {
  if (action.actionType !== ActionType.ActivateMana) {
    return []
  }
  const selections = asArray(action.manaSelections).filter(isRecord)
  if (selections.length !== 1 || asNumber(selections[0]!['selectionCount']) !== 1) {
    return []
  }
  const selectedColors = asArray(selections[0]!['options'])
    .filter(isRecord)
    .map((option) => asNumber(option['selectedColor']))
  // Preserve simultaneous outputs instead of turning their components into alternatives.
  const colors: number[] = []
  for (const option of asArray(action.manaPaymentOptions)) {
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
    manaPaymentOptions: asArray(action.manaPaymentOptions).filter(
      (option) => manaOptionColor(option, action.instanceId ?? 0) === manaColor,
    ),
    manaSelections: asArray(action.manaSelections)
      .filter(isRecord)
      .map((selection) => ({
        ...selection,
        options: asArray(selection['options']).filter(
          (option) => isRecord(option) && asNumber(option['selectedColor']) === manaColor,
        ),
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
