import { ActionType, ZoneType } from '../generated/gre'
import { companionOffer, manaColorLabel } from './gre-labels'
import type { AbilityMeta, CardMeta, LegalAction } from './gre-view-types'

type LabelFields = Omit<LegalAction, 'label'>

/** The halves, faces and forms that have an action type of their own. */
const CAST_FORMS = new Map<ActionType, string>([
  [ActionType.CastLeft, 'Left half'],
  [ActionType.CastRight, 'Right half'],
  [ActionType.CastAdventure, 'Adventure'],
  [ActionType.CastMdfc, 'MDFC'],
  [ActionType.CastPrototype, 'Prototype'],
  [ActionType.CastLeftRoom, 'Left Room'],
  [ActionType.CastRightRoom, 'Right Room'],
  [ActionType.CastOmen, 'Omen'],
])

/** An action in full, naming its card: "Cast Think Twice (Flashback) from graveyard". */
export function actionLabel(action: LabelFields): string {
  const { actionType, cardName, manaCost } = action
  if (companionOffer(action)) {
    return `Put ${cardName} into hand`
  }
  const named = (verb: string) => (cardName ? `${verb} ${cardName}` : verb)
  const zone = actionZoneLabel(action.zoneType)
  const form = CAST_FORMS.get(actionType)
  if (form) {
    return `${named('Cast')} (${form})${zone}`
  }
  const ability = abilityWords(action)
  if (ability) {
    return `${cardName} — ${ability}`
  }
  switch (actionType) {
    case ActionType.Cast:
      return `${named('Cast')}${inBrackets(castReason(action))}${zone}`
    case ActionType.Activate:
      return `${named('Activate')}${inBrackets(castReason(action))}${zone}`
    case ActionType.Play:
      return `${named('Play')}${zone}`
    case ActionType.PlayMdfc:
      return `${named('Play')} (MDFC)${zone}`
    case ActionType.SpecialTurnFaceUp:
      // Cloak and manifest name no keyword; morph and disguise do.
      return `${named('Turn')} face up${manaCost ? ` ${manaCost}` : ''}${inBrackets(action.keyword)}${zone}`
    case ActionType.Pass:
      return 'Pass priority'
    default:
      return cardName
        ? `Use ${cardName}${zone}${colorSuffix(action)}`
        : `Continue${colorSuffix(action)}`
  }
}

/** What tells an offer from the card's others, for a menu that already names the card. */
export function actionTitle(action: LabelFields): string {
  const form = CAST_FORMS.get(action.actionType)
  if (!form && action.actionType !== ActionType.Cast) {
    return abilityWords(action) ?? actionLabel(action)
  }
  const zone = actionZoneLabel(action.zoneType)
  if (form) {
    return `${form}${zone}`
  }
  const heading = castHeading(action)
  return action.abilityText || action.grantedBy
    ? (heading ?? 'Cast')
    : `${heading ?? ''}${zone}`.trim() || 'Cast'
}

/** The action beside an already visible face. The offered cost is presented separately. */
export function inspectionActionTitle(action: LabelFields): string {
  if (companionOffer(action)) {
    return 'Put into hand'
  }
  const form = CAST_FORMS.get(action.actionType)
  if (form) {
    return `Cast ${form}`
  }
  switch (action.actionType) {
    case ActionType.Cast:
      return `Cast${inBrackets(castHeading(action))}`
    case ActionType.Play:
    case ActionType.PlayMdfc:
      return 'Play land'
    case ActionType.Activate:
      return action.activationKeyword === 'Channel'
        ? 'Channel'
        : activationRules(action) || 'Activate'
    case ActionType.SpecialTurnFaceUp:
      return 'Turn face up'
    default:
      return actionTitle(action)
  }
}

/** The reason for a cast in a word or a name. The words of an ability go below it instead. */
export function castHeading(action: LabelFields): string | undefined {
  if (action.actionType !== ActionType.Cast) {
    return undefined
  }
  return action.abilityText ? action.grantedBy : castReason(action)
}

/**
 * The cost to show after an action's words: none when they already state it, as "Equip {3}" and
 * turning a card face up do. A reduced cost is another cost and is still shown.
 */
export function actionCostSuffix(
  action: Pick<LegalAction, 'actionType' | 'manaCost' | 'costInText'>,
): string {
  return action.costInText || action.actionType === ActionType.SpecialTurnFaceUp
    ? ''
    : (action.manaCost ?? '')
}

/** The words of an activated or mana ability, or undefined when they are not known. */
function abilityWords(action: LabelFields): string | undefined {
  const { actionType } = action
  const abilityText = activationRules(action)
  return abilityText &&
    (actionType === ActionType.Activate || actionType === ActionType.ActivateMana)
    ? `${abilityText}${inBrackets(castReason(action))}${actionZoneLabel(action.zoneType)}${colorSuffix(action)}`
    : undefined
}

/** Why an alternative cost is offered, in the words of its most exact known source. */
function castReason(action: LabelFields): string | undefined {
  return (
    action.keyword ??
    (action.actionType === ActionType.Cast
      ? (action.grantedBy ?? action.abilityText)
      : undefined) ??
    (action.alternativeGrpId > 0 ? 'Alt cost' : undefined)
  )
}

function inBrackets(words: string | undefined): string {
  return words ? ` (${words})` : ''
}

function colorSuffix({ manaColor, onlyManaColor }: LabelFields): string {
  const color = manaColor ?? onlyManaColor
  return color === undefined ? '' : ` (${manaColorLabel(color)})`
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

// The engine offers these by the card's own ability row, which names them.
const rowKeywords = [
  ...castKeywords.values(),
  'Awaken',
  'Bestow',
  'Freerunning',
  'Miracle',
  'More Than Meets the Eye',
  'Prowl',
  'Web-slinging',
]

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
  return base ?? namedCastKeyword(row?.keyword) ?? namedCastKeyword(row?.keywordTitle)
}

function namedCastKeyword(value: string | null | undefined): string | undefined {
  const keyword = value?.trim().toLowerCase()
  return rowKeywords.find((name) => name.toLowerCase() === keyword)
}

function activationRules({ abilityText, loyaltyCost }: LabelFields): string | undefined {
  return abilityText && loyaltyCost ? `${loyaltyCost}: ${abilityText}` : abilityText
}
