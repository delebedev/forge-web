import { artworkFrom } from '@shared/cards/card-artwork'
import { enumName } from '@engine/wire/gre-proto'
import { stackAbilityRules } from './ability-text'
import { manaAbilityTapsSource } from './gre-ability-view'
import { forgeCounterTotals } from './counter-state'
import { emblemCardView } from './emblem-projection'
import {
  ActionType,
  AttackState,
  BlockState,
  CardColor,
  CardType,
  GameObjectType,
  ZoneType,
  type Action,
} from '../generated/gre'
import { displayEnumName } from './gre-candidates'
import {
  isRoom,
  objectName,
  objectZoneType,
  offersShownFace,
  presentationObject,
} from './gre-tables'
import type { GameObject, GreTables } from './gre-tables'
import { abilityCard } from './gre-view-types'
import type {
  CardFaceView,
  CardMeta,
  CardView,
  ColorSymbol,
  LegalActionIdentity,
} from './gre-view-types'

/**
 * One object as a card. `offeredFace` names a face an offer describes instead of the one the object
 * shows: its characteristics are then all printed ones, and none come from the live object.
 */
export function cardView(
  object: GameObject | undefined,
  actions: Action[],
  cardMeta: Map<number, CardMeta>,
  sourceGrpId?: number,
  zoneType?: number,
  offeredFace?: number,
): CardView | null {
  if (!object) {
    return null
  }
  if (object.type === GameObjectType.Emblem) {
    return emblemCardView(object, cardMeta)
  }
  const grpId = offeredFace ?? object.grpId ?? 0
  const described = offeredFace ? { instanceId: object.instanceId, grpId } : object
  const meta = cardMeta.get(grpId)
  const sourceMeta = sourceGrpId ? cardMeta.get(sourceGrpId) : undefined
  const linkedFaces = linkedFaceViews(meta, cardMeta)
  // A mana offer alone does not imply tapping: it may cost a sacrifice instead.
  const tapForMana =
    zoneType === ZoneType.Battlefield &&
    !object.isTapped &&
    !object.isFacedown &&
    actions.some((action) => {
      if (
        action.instanceId !== object.instanceId ||
        action.actionType !== ActionType.ActivateMana ||
        !action.abilityGrpId
      ) {
        return false
      }
      const id = action.abilityGrpId
      return manaAbilityTapsSource(id, abilityCard(id, meta, cardMeta)?.abilities?.[id])
    })
  const colors = currentColors(described)
  const ability =
    object.type === GameObjectType.Ability ? sourceMeta?.abilities?.[grpId] : undefined
  const abilityModes = ability?.modalChildGrpIds?.flatMap((id) => {
    const mode = sourceMeta?.abilities?.[id]
    return mode?.text ? [{ grpId: id, text: mode.text }] : []
  })
  const loyaltyAbilities = object.isFacedown ? undefined : printedLoyaltyAbilities(meta)
  return {
    ...(loyaltyAbilities?.length ? { loyaltyAbilities } : {}),
    instanceId: object.instanceId,
    grpId,
    objectType: object.type ?? 0,
    name:
      objectName(described, cardMeta) ??
      sourceMeta?.name ??
      (object.type === GameObjectType.Ability ? 'Ability' : 'Card'),
    typeLine: object.type === GameObjectType.Ability ? 'Ability' : currentTypeLine(described, meta),
    ...(zoneType === ZoneType.Battlefield &&
      !object.isFacedown &&
      meta?.types && { printedTypeLine: typeLine(meta) }),
    setCode: meta?.setCode ?? undefined,
    rarity: meta?.rarity ?? undefined,
    manaCost: meta?.manaCost ?? '',
    ...(colors ? { colors } : {}),
    powerToughness: powerToughness(described, meta, zoneType),
    loyalty: meta?.loyalty ?? undefined,
    defense: meta?.defense ?? undefined,
    faceLayout: meta?.faceLayout ?? undefined,
    ...(meta?.rulesUnavailable && { rulesUnavailable: true }),
    linkedFaces,
    rulesText:
      object.type === GameObjectType.Ability
        ? stackAbilityRules(ability?.text ?? '', abilityModes, sourceMeta?.rulesText)
        : (meta?.rulesText ?? ''),
    ...(abilityModes?.length ? { abilityModes } : {}),
    artwork: artworkFrom(meta) ?? artworkFrom(sourceMeta),
    // A face-down card is a placeholder by design: its identity never loads.
    ...(object.type !== GameObjectType.Ability && grpId > 0 && !meta && !object.isFacedown
      ? { detailsPending: true }
      : {}),
    faceDown: object.isFacedown === true,
    ...(object.forgeCounters?.length ? { counters: forgeCounterTotals(object.forgeCounters) } : {}),
    ...(object.isCopy === true ? { copy: true } : {}),
    ...(object.damage ? { damage: object.damage } : {}),
    tapped: object.isTapped === true,
    ...(tapForMana && { tapForMana: true }),
    ...(object.hasSummoningSickness ? { hasSummoningSickness: true } : {}),
    attacking: object.attackState === AttackState.Attacking,
    ...(object.attackState === AttackState.Attacking && object.attackInfo?.targetId
      ? { attackTargetId: object.attackInfo.targetId }
      : {}),
    blocked:
      object.blockState === BlockState.Blocked
        ? true
        : object.blockState === BlockState.Unblocked
          ? false
          : undefined,
    blocking:
      object.blockState === BlockState.Blocking ? (object.blockInfo?.attackerIds ?? []) : undefined,
    playableLand: actions.some(
      (a) => a.actionType === ActionType.Play && a.instanceId === object.instanceId,
    ),
    playableSpell: actions.some(
      (a) => a.actionType === ActionType.Cast && a.instanceId === object.instanceId,
    ),
    playableActivation: actions.some(
      (a) => a.actionType === ActionType.Activate && a.instanceId === object.instanceId,
    ),
    controllerSeatId: object.controllerSeatId ?? object.ownerSeatId ?? 0,
    keywords: object.isFacedown ? [] : (meta?.keywords ?? []),
    mechanicHelp:
      object.isFacedown || object.type === GameObjectType.Ability ? [] : (meta?.mechanicHelp ?? []),
    roomDoors: isRoom(meta)
      ? linkedFaces?.slice(0, 2).map((face) => {
          return {
            grpId: face.grpId,
            name: face.name,
            manaCost: face.manaCost,
            unlocked: false,
          }
        })
      : undefined,
  }
}

function printedLoyaltyAbilities(meta: CardMeta | undefined) {
  return meta?.loyaltyAbilityGrpIds?.flatMap((grpId) => {
    const ability = meta.abilities?.[grpId]
    return ability?.loyaltyCost ? [{ grpId, cost: ability.loyaltyCost, text: ability.text }] : []
  })
}

function linkedFaceViews(
  meta: CardMeta | undefined,
  cardMeta: Map<number, CardMeta>,
): CardFaceView[] | undefined {
  const direct = meta?.linkedFaceGrpIds
    ?.map((id) => cardMeta.get(id))
    .filter((face) => face != null)
  const parent = direct?.length === 1 && direct[0]?.name?.includes('//') ? direct[0] : undefined
  const faces = parent
    ? parent.linkedFaceGrpIds?.map((id) => cardMeta.get(id)).filter((face) => face != null)
    : direct
  const views = faces
    ?.filter((face) => face.grpId !== meta?.grpId && !face.name?.includes('//'))
    .map((face) => ({
      grpId: face.grpId,
      name: face.name ?? 'Card face',
      typeLine: typeLine(face),
      manaCost: face.manaCost ?? '',
      powerToughness: powerToughness({ instanceId: 0 }, face),
      rulesText: face.rulesText ?? '',
      artwork: artworkFrom(face),
      loyalty: face.loyalty ?? undefined,
      defense: face.defense ?? undefined,
      mechanicHelp: face.mechanicHelp,
    }))
  return views?.length ? views : undefined
}

export function cardViewForAction(
  action: Pick<LegalActionIdentity, 'instanceId' | 'grpId' | 'actionType'>,
  tables: GreTables,
  cardMeta: Map<number, CardMeta>,
): CardView | null {
  const object = tables.objects.get(action.instanceId ?? 0)
  const shown = presentationObject(object, tables)
  if (!object || !shown) {
    return null
  }
  return cardView(
    shown,
    [action],
    cardMeta,
    undefined,
    objectZoneType(object.instanceId, tables),
    offersShownFace(action, object, tables) ? undefined : action.grpId,
  )
}

export function typeLine(meta: CardMeta | undefined): string {
  const types = meta?.types?.trim() ?? ''
  const subtypes = meta?.subtypes?.trim() ?? ''
  if (types && subtypes) {
    return `${types} — ${subtypes}`
  }
  return types || subtypes
}

/** Live public characteristics take precedence over the underlying printed face. */
function currentTypeLine(object: GameObject, meta: CardMeta | undefined): string {
  if (object.cardTypes == null) {
    return object.isFacedown ? '' : typeLine(meta)
  }
  const names = (kind: string, values: number[] = []) =>
    values
      .map((value) => enumName(kind, value))
      .filter((name) => name != null)
      .map(displayEnumName)
  const types = [
    ...names('SuperType', object.superTypes),
    ...names('CardType', object.cardTypes),
  ].join(' ')
  const subtypes = names('SubType', object.subtypes).join(' ')
  return types && subtypes ? `${types} — ${subtypes}` : types || subtypes
}

const COLOR_SYMBOLS = new Map<number, ColorSymbol>([
  [CardColor.White, 'W'],
  [CardColor.Blue, 'U'],
  [CardColor.Black, 'B'],
  [CardColor.Red, 'R'],
  [CardColor.Green, 'G'],
])

/**
 * A colourless object sends no `color`, the same as an object that states no characteristics at
 * all, such as an ability or a hidden card. Only an object that states its card types is known
 * to be colourless.
 */
function currentColors(object: GameObject): ColorSymbol[] | undefined {
  if (object.isFacedown || !object.cardTypes?.length) {
    return undefined
  }
  return (object.color ?? []).flatMap((color) => COLOR_SYMBOLS.get(color) ?? [])
}

export function powerToughness(
  object: GameObject,
  meta: CardMeta | undefined,
  zoneType?: number,
): string {
  const printedVehicle =
    zoneType !== ZoneType.Battlefield &&
    !object.isFacedown &&
    /\bVehicle\b/i.test(meta?.subtypes ?? '')
  if (
    object.cardTypes != null &&
    !object.cardTypes.includes(CardType.Creature) &&
    !printedVehicle
  ) {
    return ''
  }
  const power = wrappedNumber(object.power)
  const toughness = wrappedNumber(object.toughness)
  if (power != null || toughness != null) {
    return `${power ?? ''}/${toughness ?? ''}`
  }
  if (object.isFacedown) {
    return ''
  }
  if (!meta?.power && !meta?.toughness) {
    return ''
  }
  return `${meta.power ?? ''}/${meta.toughness ?? ''}`
}

function wrappedNumber(value: { value?: number } | undefined): number | null {
  // A present protobuf wrapper can omit its default zero scalar.
  return value == null ? null : (value.value ?? 0)
}
