import { ActionType, ZoneType } from '../generated/gre'
import type { AbilityMeta, CardMeta } from './gre-view-types'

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
