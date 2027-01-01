/**
 * Pure lane/hint derivations over a `BoardSnapshot`, factored out of the
 * container so `Board` can compute them locally instead of the caller
 * threading four extra card arrays through props.
 */

import { ActionType, GameObjectType } from '@engine/generated/gre'
import type { CardView, LegalAction, PayCostCandidate } from '@engine/state/gre-view-types'
import type { BoardSnapshot } from '@engine/runtime/snapshot'
import type { PaymentPromptView, PromptView } from '@engine/state/gre-prompt-types'
import type { BoardArrow } from '@engine/state/arrow-view'

export function battlefieldOf(board: BoardSnapshot) {
  return (
    board.seatBoards?.flatMap((seat) => seat.battlefield) ?? [
      ...board.battlefield,
      ...board.opponentBattlefield,
    ]
  )
}

export function isLand(card: CardView): boolean {
  return /\bland\b/i.test(card.typeLine ?? '')
}

/** Artifact creatures count: they attack and block, so they lane with creatures. */
export function isCreature(card: CardView): boolean {
  return /\bcreature\b/i.test(card.typeLine ?? '')
}

export type BoardLanes = {
  lands: CardView[]
  creatures: CardView[]
  permanents: CardView[]
}

/**
 * Splits one battlefield into the board's three visual lanes by what each permanent is now. A
 * creature goes to the creature lane whatever else it is, since that is where attackers and
 * blockers are found: a land creature, an animated land, an artifact or enchantment creature and
 * a crewed vehicle all sit there, and return to their own lane when the effect ends. Any other
 * land goes to the land lane; everything else to the permanents lane.
 */
export function lanesOf(cards: CardView[]): BoardLanes {
  const lands: CardView[] = []
  const creatures: CardView[] = []
  const permanents: CardView[] = []

  for (const card of cards) {
    if (isCreature(card)) {
      creatures.push(card)
    } else if (isLand(card)) {
      lands.push(card)
    } else {
      permanents.push(card)
    }
  }

  return { lands, creatures, permanents }
}

export type Pile = {
  /** The card drawn for the pile — the first of its group in board order. */
  card: CardView
  /** Every instance in the pile, so a click can still address one of them. */
  members: CardView[]
}

/**
 * The facts two permanents must share to sit in one pile: everything the card
 * shows except its instance. Counters, marked damage, power and toughness,
 * tapped and phased-out state all differ between members otherwise, and the
 * pile's top card would no longer tell the truth about the rest.
 */
export function pileKeyOf(card: CardView): string {
  const { instanceId: _instanceId, ...visible } = card
  return JSON.stringify(visible)
}

/** Battlefield cards the current prompt asks about: attack, block and target candidates. */
export function promptCandidateIds(prompt: PromptView | null | undefined): Set<number> {
  switch (prompt?.kind) {
    case 'selectN':
      return new Set(
        prompt.selectNCandidates.filter((c) => !c.staticChoice).map((c) => c.instanceId),
      )
    case 'targets':
      return new Set(prompt.candidates.map((candidate) => candidate.targetInstanceId))
    case 'attackers':
      return new Set(
        (prompt.attackers ?? [])
          .flatMap((a) => [a.attackerInstanceId, a.damageRecipient?.planeswalkerInstanceId ?? 0])
          .filter(Boolean),
      )
    case 'blockers':
      return new Set(
        (prompt.blockers ?? []).flatMap((blocker) => [
          blocker.blockerInstanceId,
          ...blocker.attackers.map((attacker) => attacker.attackerInstanceId),
        ]),
      )
    default:
      return new Set()
  }
}

export const isMana = (action: Pick<LegalAction, 'actionType'>) =>
  action.actionType === ActionType.ActivateMana || action.actionType === ActionType.FloatMana

/** Cards with an offered action other than a mana ability. */
export function actionCardIds(actions: readonly LegalAction[]): number[] {
  return actions.filter((action) => !isMana(action)).map((action) => action.instanceId)
}

/**
 * Each card's offered mana abilities, as part of its pile identity. A pile's top
 * card still offers its mana ability, and tapping it moves that one card out, as
 * land piles always did; a copy offered no mana (a summoning-sick creature)
 * never shares a pile with one that is.
 */
export function manaOffersOf(actions: readonly LegalAction[]): Map<number, string> {
  const offers = new Map<number, string[]>()
  for (const action of actions.filter(isMana)) {
    const ids = offers.get(action.instanceId) ?? []
    // The label carries a chosen colour that no card field shows (one banner set to blue, one to red).
    ids.push(
      [
        action.actionType,
        action.abilityGrpId,
        action.manaColor,
        action.manaCost,
        action.label,
      ].join(':'),
    )
    offers.set(action.instanceId, ids)
  }
  return new Map([...offers].map(([id, ids]) => [id, ids.sort().join(',')]))
}

/**
 * Groups identical permanents into piles (see `pileKeyOf`, plus each card's
 * `manaOffers`). Anything the player can act on stays on its own, since a pile
 * would hide which instance an action belongs to: a playable card, a card in
 * combat, a ring-bearer, a prepared creature, and every id in `standAlone`
 * (attachment hosts, prompt candidates, cards with an offered action other than
 * a mana ability, stack arrow ends). Order follows first appearance.
 */
export function pilesOf(
  cards: CardView[],
  standAlone: ReadonlySet<number> = new Set(),
  manaOffers: ReadonlyMap<number, string> = new Map(),
): Pile[] {
  const piles: Pile[] = []
  const byKey = new Map<string, Pile>()

  for (const card of cards) {
    const actionable =
      card.playableLand ||
      card.playableSpell ||
      card.playableActivation ||
      card.attacking ||
      card.blocked != null ||
      (card.blocking?.length ?? 0) > 0 ||
      card.ringBearer ||
      card.prepared ||
      standAlone.has(card.instanceId)
    const key = actionable
      ? `solo:${card.instanceId}`
      : `${pileKeyOf(card)}|${manaOffers.get(card.instanceId) ?? ''}`
    const existing = byKey.get(key)
    if (existing) {
      existing.members.push(card)
      continue
    }
    const pile: Pile = { card, members: [card] }
    byKey.set(key, pile)
    piles.push(pile)
  }

  return piles
}

export function viewerHasDecision(
  board: Pick<BoardSnapshot, 'canPass' | 'legalActions' | 'prompt'>,
): boolean {
  return board.canPass || board.legalActions.length > 0 || board.prompt != null
}

export function attachedPermanent(card: CardView) {
  return card.attachedTo?.kind === 'permanent' ? card.attachedTo.instanceId : undefined
}

export function attachmentsOf(cards: CardView[]): Map<number, CardView[]> {
  const byId = new Map(cards.map((card) => [card.instanceId, card]))
  const groups = new Map<number, CardView[]>()
  for (const card of cards) {
    const host = attachedPermanent(card)
    if (!host || !byId.has(host)) {
      continue
    }
    const seen = new Set([card.instanceId])
    let parent: CardView | undefined = byId.get(host)
    while (parent && !seen.has(parent.instanceId)) {
      seen.add(parent.instanceId)
      parent = byId.get(attachedPermanent(parent) ?? 0)
    }
    if (parent) {
      continue
    }
    const group = groups.get(host) ?? []
    group.push(card)
    groups.set(host, group)
  }
  return groups
}

export function paymentChoices(
  view: PaymentPromptView,
  cards: CardView[],
  targetArrows: readonly BoardArrow[] = [],
): PayCostCandidate[] {
  const candidates = view.payCostCandidates ?? []
  if (view.attackCost) {
    return candidates
  }
  const mana = manaChoices(
    candidates.filter(({ actionType }) => actionType === ActionType.ActivateMana),
    cards,
    view.optional ? [] : targetArrows,
    !!view.optional,
  )
  // With one optional mana choice, the Pay button already chooses it.
  if (view.optional) {
    return mana.length > 1 ? mana : []
  }
  return [...candidates.filter(({ actionType }) => actionType !== ActionType.ActivateMana), ...mana]
}

/** Identically named sources say what sets them apart; only optional payments group equivalent choices. */
function manaChoices(
  candidates: PayCostCandidate[],
  cards: CardView[],
  targetArrows: readonly BoardArrow[],
  collapse: boolean,
): PayCostCandidate[] {
  const byId = new Map(cards.map((card) => [card.instanceId, card]))
  const attachments = attachmentsOf(cards)
  const targeted = new Set(targetArrows.map(({ to }) => Number(to)))
  const choices = new Map<string, { state: string; candidate: PayCostCandidate }[]>()
  for (const candidate of candidates) {
    const card = byId.get(candidate.instanceId)
    const state = [
      card ? stateText(card, attachments.get(card.instanceId) ?? []) : '',
      targeted.has(candidate.instanceId) ? 'targeted' : '',
    ]
      .filter(Boolean)
      .join(', ')
    const offer = `${candidate.name}/${candidate.abilityGrpId}`
    const copies = choices.get(offer) ?? []
    choices.set(offer, copies)
    if (!collapse || !copies.some((choice) => choice.state === state)) {
      copies.push({ state, candidate })
    }
  }
  return [...choices.values()].flatMap((copies) => {
    const differs = copies.some(({ state }) => state !== copies[0]!.state)
    return copies.map(({ state, candidate }) =>
      differs && state ? { ...candidate, name: `${candidate.name} (${state})` } : candidate,
    )
  })
}

/** What sets a permanent apart from an untouched copy of its card. */
function stateText(card: CardView, attachments: CardView[]): string {
  return [
    ...attachments.map((attachment) => attachment.name).sort(),
    ...(card.counters ?? []).map(({ name, count }) => `${name} ×${count}`),
    /\bcreature\b/i.test(card.typeLine) ? card.powerToughness : '',
    card.damage ? `${card.damage} damage` : '',
    ...(card.grantedKeywords ?? []),
    ...(card.chosenValues ?? []).map(({ label }) => label),
    card.ringBearer ? 'Ring-bearer' : '',
    card.prepared ? ['Prepared', card.prepared.spell].filter(Boolean).join(' · ') : '',
    card.attacking ? 'attacking' : '',
    card.blocking?.length ? 'blocking' : '',
  ]
    .filter(Boolean)
    .join(', ')
}

export type SupportKind = 'planeswalker' | 'enchantment' | 'artifact' | 'token' | 'other'

/** Left to right in the support lane: what can be attacked, then lasting effects, then gear, then tokens. */
const SUPPORT_KIND_ORDER: SupportKind[] = [
  'planeswalker',
  'enchantment',
  'artifact',
  'other',
  'token',
]

/** The kind that places a noncreature, nonland permanent in the support lane: its object type, then its type line. */
function supportKindOf(card: CardView): SupportKind {
  const type = card.typeLine ?? ''
  if (card.objectType === GameObjectType.Token) {
    return 'token'
  }
  if (/\b(planeswalker|battle)\b/i.test(type)) {
    return 'planeswalker'
  }
  if (/\benchantment\b/i.test(type)) {
    return 'enchantment'
  }
  if (/\bartifact\b/i.test(type)) {
    return 'artifact'
  }
  return 'other'
}

/** Support piles grouped by kind, in lane order, keeping arrival order within a kind. */
export function supportKindsOf(piles: Pile[]): { kind: SupportKind; piles: Pile[] }[] {
  return SUPPORT_KIND_ORDER.map((kind) => ({
    kind,
    piles: piles.filter((pile) => supportKindOf(pile.card) === kind),
  })).filter((group) => group.piles.length > 0)
}
