import { enumName } from '@engine/wire/gre-proto'
import { stackAbilityRules } from './ability-text'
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
import { objectZoneType } from './gre-tables'
import type { GameObject, GreTables } from './gre-tables'
import type {
  AbilityMeta,
  CardFaceView,
  CardMeta,
  CardView,
  ColorSymbol,
  LegalActionIdentity,
} from './gre-view-types'

export function cardView(
  object: GameObject | undefined,
  actions: Action[],
  cardMeta: Map<number, CardMeta>,
  sourceGrpId?: number,
  zoneType?: number,
): CardView | null {
  if (!object) {
    return null
  }
  if (object.type === GameObjectType.Emblem) {
    return emblemCardView(object, cardMeta)
  }
  const grpId = object.grpId ?? 0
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
      const effect = meta?.abilities?.[action.abilityGrpId]?.text.trim()
      if (!effect) {
        return false
      }
      const lines = meta?.rulesText
        ?.split(/\\n|\r?\n/)
        .filter((line) => line.endsWith(': ' + effect))
      return lines?.length === 1 && lines[0]!.split(':')[0]!.includes('{T}')
    })
  const colors = currentColors(object)
  const ability =
    object.type === GameObjectType.Ability ? sourceMeta?.abilities?.[grpId] : undefined
  const abilityModes = ability?.modalChildGrpIds?.flatMap((id) => {
    const mode = sourceMeta?.abilities?.[id]
    return mode?.text ? [{ grpId: id, text: mode.text }] : []
  })
  return {
    instanceId: object.instanceId,
    grpId,
    objectType: object.type ?? 0,
    name:
      meta?.name ??
      sourceMeta?.name ??
      (object.type === GameObjectType.Ability ? 'Ability' : 'Card'),
    typeLine: object.type === GameObjectType.Ability ? 'Ability' : currentTypeLine(object, meta),
    ...(zoneType === ZoneType.Battlefield &&
      !object.isFacedown &&
      meta?.types && { printedTypeLine: typeLine(meta) }),
    setCode: meta?.setCode ?? undefined,
    rarity: meta?.rarity ?? undefined,
    manaCost: meta?.manaCost ?? '',
    ...(colors ? { colors } : {}),
    powerToughness: powerToughness(object, meta, zoneType),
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
    artist: meta?.imageUrl != null ? meta.artist : sourceMeta?.artist,
    imageUrl: meta?.imageUrl ?? sourceMeta?.imageUrl ?? '',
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
      artist: face.artist,
      imageUrl: face.imageUrl ?? '',
      loyalty: face.loyalty ?? undefined,
      defense: face.defense ?? undefined,
      mechanicHelp: face.mechanicHelp,
    }))
  return views?.length ? views : undefined
}

export function isRoom(meta: CardMeta | undefined): boolean {
  return (
    meta?.subtypes?.split(/\s+/).includes('Room') === true && meta.name?.includes('//') === true
  )
}

export function cardViewForAction(
  action: Pick<LegalActionIdentity, 'instanceId' | 'grpId' | 'actionType'>,
  tables: GreTables,
  cardMeta: Map<number, CardMeta>,
): CardView | null {
  const object = tables.objects.get(action.instanceId ?? 0)
  if (!object) {
    return null
  }
  const grpId = action.grpId ?? object.grpId ?? 0
  const view = cardView(
    { ...object, grpId },
    [action],
    cardMeta,
    undefined,
    objectZoneType(object.instanceId, tables),
  )
  // The object's colours are those of the face it shows, not of another face it offers.
  if (view && grpId !== object.grpId) {
    delete view.colors
  }
  // An offered exile cast describes the inspected spell, not a concealed permanent.
  if (
    view &&
    action.actionType === ActionType.Cast &&
    objectZoneType(object.instanceId, tables) === ZoneType.Exile
  ) {
    const inspected = { ...object, isFacedown: false }
    view.typeLine = currentTypeLine(inspected, cardMeta.get(grpId))
    view.powerToughness = powerToughness(inspected, cardMeta.get(grpId))
  }
  return view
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

export function actionLabel(
  actionType: number,
  cardName: string,
  alternativeGrpId = 0,
  zoneType = 0,
  abilityText = '',
  castKeyword?: string,
  manaCost = '',
): string {
  const name =
    actionType === ActionType.Cast || actionType === ActionType.SpecialTurnFaceUp
      ? castKeyword
      : castKeywords.get(alternativeGrpId)
  const suffix = name ? ` (${name})` : alternativeGrpId > 0 ? ' (Alt cost)' : ''
  const zoneSuffix = actionZoneLabel(zoneType)
  switch (actionType) {
    case ActionType.Cast:
      return `${cardName ? `Cast ${cardName}` : 'Cast'}${suffix}${zoneSuffix}`
    case ActionType.Activate:
      return abilityText
        ? `${cardName} — ${abilityText}${suffix}${zoneSuffix}`
        : `${cardName ? `Activate ${cardName}` : 'Activate'}${suffix}${zoneSuffix}`
    case ActionType.ActivateMana:
      return abilityText
        ? `${cardName} — ${abilityText}${suffix}${zoneSuffix}`
        : cardName
          ? `Use ${cardName}${zoneSuffix}`
          : 'Continue'
    case ActionType.Play:
      return `${cardName ? `Play ${cardName}` : 'Play'}${zoneSuffix}`
    case ActionType.CastLeft:
      return specialCardActionLabel('Cast', cardName, 'Left half', zoneSuffix)
    case ActionType.CastRight:
      return specialCardActionLabel('Cast', cardName, 'Right half', zoneSuffix)
    case ActionType.CastAdventure:
      return specialCardActionLabel('Cast', cardName, 'Adventure', zoneSuffix)
    case ActionType.CastMdfc:
      return specialCardActionLabel('Cast', cardName, 'MDFC', zoneSuffix)
    case ActionType.PlayMdfc:
      return specialCardActionLabel('Play', cardName, 'MDFC', zoneSuffix)
    case ActionType.CastPrototype:
      return specialCardActionLabel('Cast', cardName, 'Prototype', zoneSuffix)
    case ActionType.CastLeftRoom:
      return specialCardActionLabel('Cast', cardName, 'Left Room', zoneSuffix)
    case ActionType.CastRightRoom:
      return specialCardActionLabel('Cast', cardName, 'Right Room', zoneSuffix)
    case ActionType.CastOmen:
      return specialCardActionLabel('Cast', cardName, 'Omen', zoneSuffix)
    case ActionType.SpecialTurnFaceUp:
      // Cloak and manifest name no keyword; morph and disguise do.
      return `Turn ${cardName ? `${cardName} ` : ''}face up${manaCost ? ` ${manaCost}` : ''}${name ? ` (${name})` : ''}${zoneSuffix}`
    case ActionType.Pass:
      return 'Pass priority'
    default:
      return cardName ? `Use ${cardName}${zoneSuffix}` : 'Continue'
  }
}

function specialCardActionLabel(
  verb: 'Cast' | 'Play',
  cardName: string,
  mode: string,
  zoneSuffix: string,
): string {
  return `${cardName ? `${verb} ${cardName}` : verb} (${mode})${zoneSuffix}`
}

function actionZoneLabel(zoneType: number): string {
  switch (zoneType) {
    case ZoneType.Library:
      return ' from library'
    case ZoneType.Graveyard:
      return ' from graveyard'
    case ZoneType.Exile:
      return ' from exile'
    case ZoneType.Command:
      return ' from command zone'
    case ZoneType.Sideboard:
      return ' from sideboard'
    default:
      return ''
  }
}

export function actionTypeUsesAbilityRail(actionType: number, abilityGrpId: number): boolean {
  return actionType === ActionType.Cast && abilityGrpId > 0 && abilityGrpId !== 0
}

// GRE may reference the base directly, or an individual ability row on the card or its grantor.
const castKeywords = new Map<number, string>([
  [35, 'Flashback'],
  [36, 'Madness'],
  [37, 'Morph'],
  [63, 'Suspend'],
  [75, 'Evoke'],
  [82, 'Retrace'],
  [97, 'Overload'],
  [147, 'Emerge'],
  [170, 'Jump-start'],
  [174, 'Spectacle'],
  [199, 'Escape'],
  [203, 'Mutate'],
  [208, 'Foretell'],
  [215, 'Disturb'],
  [221, 'Cleave'],
  [240, 'Blitz'],
  [274, 'Dash'],
  [307, 'Disguise'],
  [328, 'Plot'],
  [352, 'Impending'],
  [356, 'Surge'],
  [362, 'Harmonize'],
  [371, 'Warp'],
  [383, 'Mayhem'],
  [394, 'Sneak'],
  [421, 'Beam me up'],
  [205572, 'Paradigm'],
  [8100006, 'Airbend'],
])

export function castKeywordName(
  id: number,
  row?: AbilityMeta,
  card?: CardMeta,
): string | undefined {
  // Face-down hand casts share 307. Only the offered card distinguishes Morph from Disguise.
  if (id === 307) {
    const candidates = card?.keywords?.filter((name) =>
      ['Morph', 'Megamorph', 'Disguise'].includes(name),
    )
    return candidates?.length === 1 ? candidates[0] : undefined
  }
  const base = castKeywords.get(id) ?? castKeywords.get(row?.baseId ?? 0)
  // Megamorph rows share Morph's base id. Only the offered card tells them apart.
  if (
    base === 'Morph' &&
    card?.keywords?.includes('Megamorph') &&
    !card.keywords.includes('Morph')
  ) {
    return 'Megamorph'
  }
  if (base || !row?.keyword) {
    return base
  }

  // Older journals and some grants carry only a keyword, sometimes with its cost.
  const keyword = row.keyword.replace(/\s*(?:\{[^}]+\})+$/, '').trim()
  return [...castKeywords.values()].find((name) => name.toLowerCase() === keyword.toLowerCase())
}
