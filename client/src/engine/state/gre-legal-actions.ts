import { PROMPT_IDS } from '@engine/generated/prompt-catalog'
import {
  ActionType,
  AnnotationType,
  ZoneType,
  type AnnotationInfo,
  type ManaPaymentOption,
  type ManaSelection,
  type Action,
} from '../generated/gre'
import { actionLabel, actionTypeUsesAbilityRail, castKeywordName } from './gre-action-label'
import { manaRequirementsText } from './gre-labels'
import { annotationDetailInt, annotationHasType } from './gre-records'
import {
  isRoom,
  objectIsPhasedOut,
  objectLabel,
  objectName,
  objectZoneType,
  offersShownFace,
  presentationGrpId,
  presentationObject,
  requestSource,
} from './gre-tables'
import type { GreTables } from './gre-tables'
import { abilityCard, legalActionIdentityKey, legalActionKey } from './gre-view-types'
import type { AbilityMeta, CardMeta, LegalAction, LegalActionIdentity } from './gre-view-types'

export function deriveLegalActions(
  actions: Action[],
  tables: GreTables,
  cardMeta: Map<number, CardMeta>,
  /** The persistent rows the viewer may see. They name the keywords that effects give. */
  annotations: readonly AnnotationInfo[] = [],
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
    const isCast = actionType === ActionType.Cast
    // 149 is the shared free-cast cost. The ability identifies which effect granted it.
    const castId = isCast
      ? alternativeGrpId === 149 && abilityGrpId
        ? abilityGrpId
        : alternativeGrpId || abilityGrpId
      : 0
    const costId = isCast ? castId : alternativeGrpId
    const costAbility = abilityCard(costId, meta, cardMeta)?.abilities?.[costId]
    const keyword =
      costId > 0
        ? (castKeywordName(costId, costAbility, meta) ??
          castKeywordName(dynamicBaseId(costId, instanceId, annotations), undefined, meta))
        : undefined
    const grantedBy =
      castId > 0 && !keyword ? grantingCard(identity, castId, meta, tables, cardMeta) : undefined
    const activated =
      actionType === ActionType.Activate || actionType === ActionType.ActivateMana
        ? abilityCard(abilityGrpId, meta, cardMeta)?.abilities?.[abilityGrpId]
        : undefined
    const abilityText = isCast
      ? keyword
        ? undefined
        : costAbility?.text
      : activationText(activated)
    const colors = manaActionColors(action)
    const payWith = (action.autoTapSolution?.autoTapActions ?? [])
      .map((step) => step.instanceId ?? 0)
      .filter((id, index, ids) => id > 0 && ids.indexOf(id) === index)
    const view: Omit<LegalAction, 'label'> = {
      ...identity,
      zoneType,
      hasAlternativeCost:
        alternativeGrpId > 0 || actionTypeUsesAbilityRail(actionType, abilityGrpId),
      ...(castId > 0
        ? { alternativeKeyword: keyword?.toLowerCase().replaceAll(/[- ]/g, '_') ?? 'unknown' }
        : {}),
      ...(keyword ? { keyword } : {}),
      ...(grantedBy ? { grantedBy } : {}),
      ...(abilityText ? { abilityText } : {}),
      ...(activated?.keyword ? { activationKeyword: activated.keyword } : {}),
      ...(activated?.keyword && endsInCost(activated.text, manaCost) ? { costInText: true } : {}),
      cardName,
      shouldStop: action.shouldStop === true,
      ...(manaCost ? { manaCost } : {}),
      ...(payWith.length > 0 ? { payWith } : {}),
      ...(colors.length === 1 ? { onlyManaColor: colors[0]! } : {}),
    }
    const views = colors.length > 1 ? colors.map((manaColor) => ({ ...view, manaColor })) : [view]
    return views.map((offer) => ({ ...offer, label: actionLabel(offer) }))
  })
}

function activationText(ability?: AbilityMeta): string | undefined {
  if (!ability?.text) {
    return undefined
  }
  const cost = [ability.tapsSource && '{T}', ability.otherActivationCost].filter(Boolean).join(', ')
  return cost ? `${cost}: ${ability.text}` : ability.text
}

/**
 * Whether a keyword ability's words are its name and exactly this cost: "Mountaincycling {2}",
 * "Reinforce 2—{2}{W}". Only the order of the symbols may differ. A raised or reduced cost does
 * not match, so it is still shown.
 */
function endsInCost(text: string, manaCost: string): boolean {
  return /^[^{}]+[ —](?:\{[^{}]+\})+$/.test(text) && sortedSymbols(text) === sortedSymbols(manaCost)
}

function sortedSymbols(text: string): string {
  return (text.match(/\{[^{}]+\}/g) ?? []).sort().join('')
}

/** The keyword's own ID when an effect gave this card the ability, at a cost of its own. */
function dynamicBaseId(
  abilityGrpId: number,
  instanceId: number,
  annotations: readonly AnnotationInfo[],
): number {
  const row = annotations.find(
    (annotation) =>
      annotationHasType(annotation, AnnotationType.DynamicAbility) &&
      annotation.affectedIds?.includes(instanceId) &&
      annotationDetailInt(annotation, 'grpid') === abilityGrpId,
  )
  return row ? annotationDetailInt(row, 'base_grpid') : 0
}

/**
 * The other card that allows a cast: the one the offer names, else the one name shared by every
 * visible permanent that prints the ability.
 */
function grantingCard(
  { instanceId, sourceId }: LegalActionIdentity,
  abilityGrpId: number,
  own: CardMeta | undefined,
  tables: GreTables,
  cardMeta: Map<number, CardMeta>,
): string | undefined {
  const { source } = requestSource(sourceId === instanceId ? 0 : sourceId, tables, cardMeta)
  if (source) {
    return source.name
  }
  if (own?.abilities?.[abilityGrpId]) {
    return undefined
  }
  const names = new Set<string>()
  for (const object of tables.objects.values()) {
    if (
      !object.isFacedown &&
      objectZoneType(object.instanceId, tables) === ZoneType.Battlefield &&
      !objectIsPhasedOut(object.instanceId, tables) &&
      cardMeta.get(presentationGrpId(object, tables))?.abilities?.[abilityGrpId]
    ) {
      names.add(objectLabel(object.instanceId, tables, cardMeta))
    }
  }
  return names.size === 1 ? [...names][0] : undefined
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
const FREE_CAST_OFFER_PROMPTS = new Set<number>([
  PROMPT_IDS.FREE_CAST_FROM_REVEAL,
  PROMPT_IDS.FREE_CAST_ARCANIST,
  PROMPT_IDS.FREE_CAST_WIZARDS_LAIR,
  PROMPT_IDS.FREE_CAST_WAVERIDER,
])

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
