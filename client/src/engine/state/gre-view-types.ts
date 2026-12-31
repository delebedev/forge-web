import { type CardArtwork, type ArtworkFields } from '@shared/cards/card-artwork'
import type { SeatMarker } from './seat-state'
import {
  ActionType,
  type CastingTimeOptionType,
  type DamageRecipient,
  type ManaColor,
  type HighlightType,
} from '../generated/gre'

export type ObjectId = number

export type CardCounter = { type: number | string; name: string; count: number }

/** One of the five colours, as mana costs write it. */
export type ColorSymbol = 'W' | 'U' | 'B' | 'R' | 'G'

export type CardFaceView = {
  grpId: number
  name: string
  typeLine: string
  manaCost: string
  /** The object's current colours, on the face the object shows. Draw from `cardColors`. */
  colors?: ColorSymbol[]
  powerToughness: string
  rulesText: string
  artwork?: CardArtwork
  loyalty?: string
  defense?: string
  mechanicHelp?: MechanicHelp[]
}

export type ExileLink =
  | { kind: 'linked'; name?: string; temporary: boolean }
  | { kind: 'permission' | 'prepared'; name?: string }

export type EffectSource = {
  instanceId: number
  name: string
  imageUrl?: string
  text?: string
}

export type PermanentEffect = {
  source: EffectSource
  changes: ('types' | 'stats' | 'control')[]
  /** The same ability still has this permanent as a confirmed target. */
  targeted?: true
}

export type CardView = {
  triggeredBy?: { instanceId: number; name: string }[]
  /** Estimate published for this stack object when it was cast or activated. */
  predictedDamage?: number
  exileLinks?: ExileLink[]
  /** Cards this permanent exiled for a time, oldest first, except those offered for play. */
  exiledCards?: CardView[]
  instanceId: number
  grpId: number
  /**
   * The object kind, so a view can tell a card from an ability on the stack.
   * Absent on hand-built scenes, which have no server object behind them.
   */
  objectType?: number
  name: string
  /**
   * The card's details have not loaded yet, so its name and face are placeholders. A card that
   * leaves a hidden zone, such as an opponent's spell cast from hand, starts this way; an ability
   * is pending while its source is. Never set on a face-down card. Set only when true.
   */
  detailsPending?: boolean
  rulesUnavailable?: boolean
  setCode?: string
  rarity?: string
  typeLine: string
  manaCost: string
  /**
   * The object's current colours, empty when it is colourless. Absent when nothing states them,
   * such as outside a match or on a face-down card. Draw from `cardColors`, not from this.
   */
  colors?: ColorSymbol[]
  powerToughness: string
  loyalty?: string
  defense?: string
  faceLayout?: string
  linkedFaces?: CardFaceView[]
  /** Printed rules text for the visible face. Older replay metadata may omit it. */
  rulesText?: string
  faceDown?: boolean
  /**
   * The printed face of a face-down card whose identity is private to the
   * viewer, such as their own manifested or cloaked permanent. Absent when the
   * viewer may not see the hidden face.
   */
  hiddenFace?: CardView
  /** True when the projected seat is the only seat allowed to see `hiddenFace`. */
  hiddenFaceSoleViewer?: boolean
  phasedOut?: boolean
  /**
   * Generic mana added to casting this commander from the command zone (CR 903.8), from its
   * Commander designation. Set only above zero.
   */
  commanderTax?: number
  inactiveCastCost?: string
  /** Public facts from the current decision and standing effects. */
  combatRestrictions?: string[]
  activationRestrictions?: { source: EffectSource; abilityGrpId?: number; effect?: string }[]
  printedTypeLine?: string
  abilityLoss?: EffectSource | null
  permanentEffects?: PermanentEffect[]
  /** The ability named by this permanent's self-scoped removal reminder. */
  temporaryRemoval?: { abilityGrpId?: number; text?: string }
  commander?: boolean
  /** A copy of another object, such as a token copy of a creature. Set only when true. */
  copy?: boolean
  attachedTo?: { kind: 'player'; seatId: number } | { kind: 'permanent'; instanceId: number }
  counters?: CardCounter[]
  /** Active effects on each number. A new base value alone is not a modifier. */
  modifiedStats?: 'power' | 'toughness' | 'both'
  /** Damage marked on the permanent this turn. Set only when above zero. */
  damage?: number
  tapped: boolean
  hasSummoningSickness?: boolean
  attacking: boolean
  /** What this attacker attacks: a player's seat or a planeswalker or battle instance. */
  attackTargetId?: number
  /** The permanent this attacker attacks; absent when it attacks a player. */
  attackTargetName?: string
  /** How many creatures attack this permanent. */
  attackedBy?: number
  /** Confirmed combat state, absent until blockers have been declared. */
  blocked?: boolean
  blocking?: number[]
  playableLand: boolean
  playableSpell: boolean
  tapForMana?: boolean
  playableActivation: boolean
  artwork?: CardArtwork
  controllerSeatId: number
  /** A battlefield permanent's owner, when the engine reports a different controller. */
  ownerSeatId?: number
  /** The catalog's modes for this particular stack ability. */
  abilityModes?: ReadonlyArray<{ grpId: number; text: string }>
  /** Child mode IDs confirmed by persistent target groups on this stack instance. */
  targetedModeGrpIds?: number[]
  /** The card that created this stack ability, when its object is available. */
  sourceCard?: CardView
  /** Evergreen keywords currently active on the card, for display as marks.
   *  Optional: a card built before this existed simply has none to show. */
  keywords?: string[]
  grantedKeywords?: string[]
  classLevel?: number
  /** A turn allowance, independent of loyalty counters and legal actions at this priority. */
  loyaltyActivationsRemaining?: number
  ringBearer?: boolean
  /** The number of distinct abilities on the current Ring emblem. */
  ringAbilities?: number
  limitedAbilities?: { text: string; usesRemaining: number }[]
  /** Abilities other than keywords that an effect gives the permanent, with the card each one belongs to. */
  grantedRules?: { text: string; from?: string }[]
  solved?: boolean
  /** Set while the permanent is prepared, with the spell its controller may cast a copy of when known. */
  prepared?: { spell?: string }
  /** A name, type or colour the permanent remembers choosing, such as Cavern of Souls' creature type. */
  chosenValues?: ChosenValue[]
  mechanicHelp?: MechanicHelp[]
  /** Ordered faces for a Room card. The first face is its left door. */
  roomDoors?: Array<{ grpId: number; name: string; manaCost: string; unlocked: boolean }>
}

export type MechanicHelp = {
  keyword: string
  title: string
  description: string
  cost?: string | null
  faceName?: string
  version?: number
  reminderAt?: number
  granted?: boolean
}

export type CastingOptionCandidate = {
  interactionKey: number
  ctoId: number
  optionType: CastingTimeOptionType
  grpId: number
  abilityGrpId: number
  minSelect: number
  maxSelect: number
  repeatsAllowed?: boolean
  /** The modes spend a budget (`isWeighted`): `maxSelect` bounds the summed weights, not the count. */
  weighted?: boolean
  /** Budget spent by the current selection: the summed weights when weighted, otherwise the count. */
  spent?: number
  selectionPayable: boolean
  label: string
  manaColors: ManaColor[]
  selectedManaColor: number | null
  modalOptions: ModalOptionCandidate[]
  selectNOptions: CastingOptionSelectCandidate[]
  effect?: CastOptionEffect
}

/** Literal instructions tied to this offered row, not a resolution prediction. */
export type CastOptionEffect = { sourceId: number; damage: number; scry: number }

export type CastingOptionSelectCandidate = {
  id: number
  label: string
}

export type ModalOptionCandidate = {
  index: number
  grpId: number
  label: string
  rulesText?: string
  additionalCost: string | null
  available: boolean
  selectable: boolean
  selected: boolean
  selectedCount?: number
  /** This mode's share of a weighted choice's budget, such as a season's paw count. */
  weight?: number
}

export type SelectNCandidate = {
  interactionKey: number
  instanceId: number
  grpId: number
  name: string
  zoneType: number
  selected: boolean
  staticChoice: boolean
  weight?: number
  /** What picking this card does, when the offered cards lead to different things. */
  outcome?: string
}

export type SearchCandidate = {
  instanceId: number
  grpId: number
  name: string
  zoneType: number
  selected: boolean
  sought: boolean
  groupId?: number
}

export type SearchGroupView = {
  groupId: number
  label: string
  minSelect: number
  maxSelect: number
  selected: number
}

export type AttackCandidate = {
  attackerInstanceId: number
  optionIndex: number
  damageRecipient: DamageRecipient
  damageRecipientKey: string
  damageRecipientName: string
  name: string
  grpId: number
  selected: boolean
}

/** A creature the game requires to attack, and whether the declaration so far does it. */
export type RequiredAttack = {
  attackerInstanceId: number
  name: string
  met: boolean
  /** Whom it must attack, when that is fewer than the other attackers may choose from. */
  recipients: { seatId?: number; name: string }[]
}

/** A creature a block requirement names, and whether the declaration so far meets it. */
export type RequiredBlock = {
  instanceId: number
  name: string
  met: boolean
  /** The short mark on its card. */
  label: 'Must block' | 'Must be blocked'
  /** "must block Craw Wurm", or "must be blocked" for an attacker. */
  text: string
}

export type BlockCandidate = {
  blockerInstanceId: number
  blockerName: string
  blockerGrpId: number
  maxAttackers?: number
  attackers: Array<{
    attackerInstanceId: number
    name: string
    grpId: number
    selected: boolean
  }>
}

export type DamageAssignmentCandidate = {
  interactionKey: number
  instanceId: number
  name: string
  grpId: number
  minDamage: number
  maxDamage: number
  assignedDamage: number
  isDefender: boolean
}

export type DamageAssignerCandidate = {
  interactionKey: number
  instanceId: number
  name: string
  grpId: number
  totalDamage: number
  assignedTotal: number
  assignments: DamageAssignmentCandidate[]
  /** It may assign all of its damage to what it attacks, as though it weren't blocked: the last assignment. */
  canIgnoreBlockers: boolean
}

export type GroupCandidate = {
  instanceId: number
  grpId: number
  name: string
  selectedGroup: number
}

export type GroupSpecCandidate = {
  index: number
  label: string
  zoneType: number
  subZoneType: number
  lowerBound: number
  upperBound: number
  count: number
}

export type OrderCandidate = {
  instanceId: number
  grpId: number
  name: string
  /** 1-based position in the chosen order, or null if not yet placed. */
  position: number | null
}

export type LegalAction = {
  actionType: ActionType
  instanceId: number
  grpId: number
  facetId: number
  abilityGrpId: number
  uniqueAbilityId: number
  sourceId: number
  alternativeGrpId: number
  alternativeSourceZcid: number
  zoneType: number
  hasAlternativeCost: boolean
  /** Only on alternative casts. 'unknown' means the offer has no recognized keyword yet. */
  alternativeKeyword?: string
  /** The keyword an alternative cost belongs to, as printed: "Flashback". */
  keyword?: string
  /** Without a keyword, the other card that allows this cast. Unset when that is unknown. */
  grantedBy?: string
  /** The words of an activated ability, or of the ability that allows a cast without a keyword. */
  abilityText?: string
  /** `abilityText` already states `manaCost`, as "Equip {3}" does. */
  costInText?: boolean
  label: string
  cardName: string
  shouldStop: boolean
  manaCost?: string
  manaColor?: number
  /** The one color a mana ability without a color choice makes. Not part of the action's identity. */
  onlyManaColor?: number
  /** Permanents the engine's proposed automatic payment taps (`autoTapSolution`), in its order. */
  payWith?: number[]
}

export type LegalActionIdentity = Pick<
  LegalAction,
  | 'actionType'
  | 'instanceId'
  | 'grpId'
  | 'facetId'
  | 'abilityGrpId'
  | 'uniqueAbilityId'
  | 'sourceId'
  | 'alternativeGrpId'
  | 'alternativeSourceZcid'
>

export function legalActionIdentityKey(identity: LegalActionIdentity): string {
  return [
    identity.actionType,
    identity.instanceId,
    identity.grpId,
    identity.facetId,
    identity.abilityGrpId,
    identity.uniqueAbilityId,
    identity.sourceId,
    identity.alternativeGrpId,
    identity.alternativeSourceZcid,
  ].join(':')
}

/**
 * Identity of an action across state updates, for list reconciliation. The
 * engine replaces the whole legal-action array on every message, so keying by
 * position would let a button keep its DOM node — and the focus on it — while
 * becoming a different action underneath.
 */
export function legalActionKey(action: LegalAction): string {
  const key = `${legalActionIdentityKey(action)}:${action.zoneType}`
  return action.manaColor === undefined ? key : `${key}:mana:${action.manaColor}`
}

export type FloatingMana = {
  key: string
  color: ManaColor
  count: number
  sourceName?: string
  persistent: boolean
  restricted: boolean
}

export type PlayerView = {
  openingCompanion?: string
  eliminated?: boolean
  seatId: number
  teamId: number
  lifeTotal: number
  /** Designations, counts, counters and commander damage on this player, in plate order. */
  markers?: SeatMarker[]
  manaPool?: FloatingMana[]
  startingLifeTotal: number
  handCount: number
  libraryCount: number
  graveyardCount: number
  exileCount: number
  isViewer: boolean
  hasPriority: boolean
  isActive: boolean
}

export type CardMeta = ArtworkFields & {
  grpId: number
  /** The title an object showing this card sends as its `name`. Older saved metadata has none. */
  titleId?: number | null
  name?: string | null
  setCode?: string | null
  rarity?: string | null
  manaCost?: string | null
  power?: string | null
  toughness?: string | null
  loyalty?: string | null
  defense?: string | null
  faceLayout?: string | null
  types?: string | null
  subtypes?: string | null
  rulesText?: string | null
  rulesUnavailable?: boolean
  /** Evergreen keywords the card is printed with. */
  keywords?: string[]
  mechanicHelp?: MechanicHelp[]
  abilities?: Record<number, AbilityMeta>
  linkedFaceGrpIds?: number[]
}

/**
 * The card that describes an ability: the card it is on, else a card that prints it. A granted
 * ability is described by the card that grants it, a copied one by the card it copies.
 */
export function abilityCard(
  grpId: number,
  own: CardMeta | undefined,
  cardMeta: ReadonlyMap<number, CardMeta>,
): CardMeta | undefined {
  if (grpId <= 0) {
    return undefined
  }
  if (own?.abilities?.[grpId]) {
    return own
  }
  for (const card of cardMeta.values()) {
    if (card.abilities?.[grpId]) {
      return card
    }
  }
  return undefined
}

export type AbilityMeta = {
  baseId?: number | null
  text: string
  modalChildGrpIds?: number[]
  manaCost?: string | null
  keyword?: string | null
}

export type TargetCandidate = {
  highlight?: HighlightType
  targetInstanceId: number
  /** A player target, whose seat id may equal some object's instance id. Set only when true. */
  isPlayer?: boolean
  targetIdx: number
  legalAction: number
  name: string
  grpId: number
  selected: boolean
}

export type DistributionCandidate = {
  instanceId: number
  grpId: number
  name: string
  /** A player recipient, whose seat id may equal some object's instance id. Set only when true. */
  isPlayer?: boolean
  amount: number
  minAmount: number
}

export type PayCostCandidate = {
  interactionKey: number
  actionIndex: number
  actionType: number
  instanceId: number
  grpId: number
  abilityGrpId: number
  /** The colour to make, for a mana source that can make more than one. */
  manaColor?: number
  name: string
}

export type ReplacementCandidate = {
  replacementEffectId: number
  sourceInstanceId: number
  name: string
  detail: string
}

export type GatherCounterCandidate = {
  interactionKey: number
  instanceId: number
  /** A player counter source, such as energy. Set only when true. */
  isPlayer?: boolean
  grpId: number
  name: string
  minAmount: number
  maxAmount: number
  amount: number
}

export type TurnView = {
  phase: string
  step: string
  /** The step the engine says follows, or a main phase. '-' when it names none. */
  next: string
  turnNumber: number
  activeSeatId: number
  prioritySeatId: number
  decisionSeatId: number
}

export type TrafficStats = {
  sentBytes: number
  recvBytes: number
  sentMessages: number
  recvMessages: number
}

export type MessageTypeEntry = {
  id: number
  time: string
  direction: 'in' | 'out'
  type: string
}

export interface ChosenValue {
  kind: 'type' | 'color' | 'card'
  label: string
}

/**
 * The engine's single price for casting this card, from every action listed for it. A choice between
 * faces, costs or abilities belongs in the casting menu and gives no price here.
 */
export function singleCastPrice(card: CardView, offers: LegalAction[]): string | undefined {
  const cast = offers.length === 1 ? offers[0] : undefined
  return cast?.actionType === ActionType.Cast &&
    !cast.hasAlternativeCost &&
    cast.cardName === card.name &&
    !card.faceDown &&
    !card.linkedFaces?.length
    ? cast.manaCost
    : undefined
}
