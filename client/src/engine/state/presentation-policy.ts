/**
 * How long a step stays on screen.
 *
 * The server sends no pacing, so every state it produces is painted the instant
 * it arrives, and a change that takes several frames to unfold is only ever seen
 * in its final position. A dwell is the client deciding to hold one step long
 * enough to be perceived.
 *
 * Two rules bound every policy here:
 *
 * - The ordinary cursor skips frames with a pending decision. During a solo
 *   turn handoff the client may finish the opening before pass or cleanup.
 *   An interactive choice or spell response brings the board to its live state.
 * - Never hold a discontinuity. A Full frame replaced the state rather than
 *   advancing it — a rollback resync is the usual cause — so there is no
 *   transition to show, and holding one would animate the change backwards.
 */
import {
  chanceFact,
  damageFact,
  isPublicPutIntoLibrary,
  viewerAnnotations,
  type Chance,
} from './game-events'
import { annotationDetail, annotationDetailInt, annotationHasType } from './gre-records'
import { objectZoneType, type GreTables } from './gre-tables'
import type { CardMeta, CardView } from './gre-view-types'
import { cardsInZone, stackObjectIds } from './gre-zone-queries'
import { AnnotationType, ZoneType, type AnnotationInfo } from '../generated/gre'
import type { GameState, Step } from './gre-accumulator'
import { processIdChanges, resolveId, traceBack, type IdChain } from './gre-id-chain'

/**
 * Just over the card's own 260ms tap rotation, so the transition completes
 * rather than being cut off part-way by the next step.
 */
export const TAP_DWELL_MS = 300

const ZONE_DWELL_MS: Record<string, number> = {
  CastSpell: 420,
  PlayLand: 300,
  Draw: 320,
  Discard: 300,
  Resolve: 460,
  Exile: 340,
  Destroy: 380,
  Sacrifice: 380,
  Bounce: 340,
  Mill: 260,
}
const GENERIC_ZONE_DWELL_MS = 360
const DAMAGE_DWELL_MS = 340
const COUNTER_DWELL_MS = 260
const RESOLUTION_DWELL_MS = 360
const TURN_DWELL_MS = 180
export const STACK_ABILITY_DWELL_MS = 650
export const COMBAT_MS = 680
export const CONTACT_AT = 0.46
export const CONTACT_MS = Math.round(COMBAT_MS * CONTACT_AT)
export const CASUALTY_MS = 840

export type PresentationMotionKind =
  'zone' | 'cast' | 'targets' | 'resolve' | 'damage' | 'tap' | 'counter' | 'turn' | 'chance'

export type PresentationHint = {
  kind: PresentationMotionKind
  amount?: number
  combatSourceId?: number
  affectedIds: number[]
  category?: string
  permanentPutIntoLibrary?: true
  chance?: Chance
}

export type PresentationZone =
  'library' | 'hand' | 'stack' | 'battlefield' | 'graveyard' | 'exile' | 'command' | 'sideboard'

export type PresentationMove = {
  key: string
  instanceId: number
  previousInstanceId?: number
  from: PresentationZone
  to: PresentationZone
  fromOwnerSeatId: number
  toOwnerSeatId: number
  /** Omitted for hidden endpoints so private card metadata cannot cross the presentation boundary. */
  card?: CardView
  category?: string
  hidden: boolean
}

/** How many steps may queue up before the cursor gives up and jumps to live. */
export const COLLAPSE_AFTER_STEPS = 8

export type DwellPolicy = {
  dwellFor(step: Step): number
}

/** Paint everything the moment it arrives — the behaviour before any of this. */
export const NO_DWELL: DwellPolicy = { dwellFor: () => 0 }

/** A short, semantic hold policy for live watch and saved transcript replay. */
export const HUMAN_DWELL: DwellPolicy = {
  dwellFor(step) {
    if (!holdable(step)) {
      return 0
    }
    return presentationDuration(step)
  },
}

/** The visual event's duration. Its caller decides whether a pending choice takes priority. */
export function presentationDuration(step: Step, hints = presentationHints(step)): number {
  if (hasNewStackAbility(step)) {
    return STACK_ABILITY_DWELL_MS
  }
  return hints.reduce((longest, hint) => Math.max(longest, dwellForHint(hint)), 0)
}

export function hasNewStackAbility(step: Step): boolean {
  // Mana abilities can be created and retired within one payment.
  let stack: Set<number> | undefined
  return viewerAnnotations(step.state, step.annotations).some(
    (annotation) =>
      annotationHasType(annotation, AnnotationType.AbilityInstanceCreated) &&
      annotation.affectedIds?.some((id) => (stack ??= stackObjectIds(step.state.tables)).has(id)),
  )
}

export type Payment = { source: number; spell: number }

/** Follow confirmed payments only. A hover suggestion can differ from the final plan. */
export function paymentsFor(step: Step): Payment[] {
  const payments: Payment[] = []
  let stack: Set<number> | undefined
  for (const row of viewerAnnotations(step.state, step.annotations)) {
    const source = row.affectorId
    if (!source || !annotationHasType(row, AnnotationType.ManaPaid)) {
      continue
    }
    for (const spell of row.affectedIds ?? []) {
      if ((stack ??= stackObjectIds(step.state.tables)).has(spell)) {
        payments.push({ source, spell })
      }
    }
  }
  return payments
}

/** Respect the browser's accessibility preference without making the store browser-only. */
export function humanDwellPolicy(reducedMotion = prefersReducedMotion()): DwellPolicy {
  return reducedMotion ? NO_DWELL : HUMAN_DWELL
}

function holdable(step: Step): boolean {
  return !step.decisionPending && !step.full
}

export function tapCount(step: Step): number {
  return step.annotations.filter((annotation) =>
    annotationHasType(annotation, AnnotationType.TappedUntappedPermanent),
  ).length
}

export function presentationHints(step: Step): PresentationHint[] {
  const hints: PresentationHint[] = []
  if (step.turnChanged) {
    hints.push({ kind: 'turn', affectedIds: [] })
  }
  for (const annotation of viewerAnnotations(step.state, step.annotations)) {
    const chance = chanceFact(annotation)
    if (chance) {
      hints.push({ kind: 'chance', affectedIds: [], chance })
      continue
    }
    const affectedIds = (annotation.affectedIds ?? []).filter((id) => id > 0)
    if (annotationHasType(annotation, AnnotationType.ZoneTransfer)) {
      const category = detailString(annotation, 'category')
      const kind: PresentationMotionKind =
        category === 'CastSpell' ? 'cast' : category === 'Resolve' ? 'resolve' : 'zone'
      const zones = step.state.tables.zones
      const from = zones.get(annotationDetailInt(annotation, 'zone_src'))
      const to = zones.get(annotationDetailInt(annotation, 'zone_dest'))
      hints.push({
        kind,
        affectedIds,
        category,
        ...(from?.type === ZoneType.Battlefield && isPublicPutIntoLibrary(annotation, from, to)
          ? { permanentPutIntoLibrary: true }
          : {}),
      })
    } else if (annotationHasType(annotation, AnnotationType.PlayerSubmittedTargets)) {
      hints.push({ kind: 'targets', affectedIds })
    } else if (annotationHasType(annotation, AnnotationType.DamageDealt)) {
      const hit = damageFact(annotation)
      const amount = hit?.amount ?? 0
      hints.push({
        kind: 'damage',
        affectedIds,
        ...(amount > 0 ? { amount } : {}),
        ...(amount > 0 && annotationDetailInt(annotation, 'type') === 1 && hit?.sourceId
          ? { combatSourceId: hit.sourceId }
          : {}),
      })
    } else if (annotationHasType(annotation, AnnotationType.TappedUntappedPermanent)) {
      hints.push({ kind: 'tap', affectedIds })
    } else if (
      annotationHasType(annotation, AnnotationType.Counter) ||
      annotationHasType(annotation, AnnotationType.CounterAdded) ||
      annotationHasType(annotation, AnnotationType.CounterRemoved)
    ) {
      hints.push({ kind: 'counter', affectedIds })
    } else if (
      annotationHasType(annotation, AnnotationType.ResolutionStart) ||
      annotationHasType(annotation, AnnotationType.ResolutionComplete)
    ) {
      hints.push({ kind: 'resolve', affectedIds })
    }
  }
  return hints
}

/**
 * Turn zone transfers and battlefield controller changes into spatial moves
 * the board can show. The state fold remains authoritative; this is only a
 * presentation read-model for the step currently being drawn.
 */
export function presentationMoves(
  step: Step,
  previous: Step | undefined,
  cardMeta: Map<number, CardMeta>,
  idChain: IdChain,
): PresentationMove[] {
  if (!previous || step.full) {
    return []
  }
  const currentCards = cardsById(step.state, cardMeta)
  const previousCards = cardsById(previous.state, cardMeta)
  const stepIdChain = processIdChanges(idChain, step.annotations)
  const moves: PresentationMove[] = []

  for (const annotation of step.annotations) {
    if (!annotationHasType(annotation, AnnotationType.ZoneTransfer)) {
      continue
    }
    const source = zoneForDetail(annotation, 'zone_src', previous.state.tables)
    const destination = zoneForDetail(annotation, 'zone_dest', step.state.tables)
    if (!source || !destination || source.zone === destination.zone) {
      continue
    }
    const category = detailString(annotation, 'category') || undefined
    if (category === 'PlayLand') {
      continue
    }
    for (const annotatedId of annotation.affectedIds ?? []) {
      if (annotatedId <= 0) {
        continue
      }
      const currentId = currentCards.has(annotatedId)
        ? annotatedId
        : resolveId(stepIdChain, annotatedId)
      const current = currentCards.get(currentId)
      const previousId = previousIdFor(currentId, annotatedId, previousCards, stepIdChain)
      const prior = previousCards.get(previousId)
      const card = current ?? prior
      if (!card) {
        continue
      }
      const fromOwnerSeatId = zoneOwner(source, prior ?? current)
      const toOwnerSeatId = zoneOwner(destination, current ?? prior)
      const hidden =
        concealedForViewer(source.zone, fromOwnerSeatId, step.state.viewerSeatId) ||
        concealedForViewer(destination.zone, toOwnerSeatId, step.state.viewerSeatId)
      moves.push({
        key: `${step.seq}:${currentId}:${source.zone}:${destination.zone}`,
        instanceId: currentId,
        from: source.zone,
        to: destination.zone,
        fromOwnerSeatId,
        toOwnerSeatId,
        ...(hidden ? {} : { card, previousInstanceId: prior?.instanceId }),
        category,
        hidden,
      })
    }
  }
  for (const [instanceId, card] of currentCards) {
    const prior = previousCards.get(instanceId)
    if (
      !prior ||
      prior.controllerSeatId === card.controllerSeatId ||
      objectZoneType(instanceId, previous.state.tables) !== ZoneType.Battlefield ||
      objectZoneType(instanceId, step.state.tables) !== ZoneType.Battlefield
    ) {
      continue
    }
    moves.push({
      key: `${step.seq}:${instanceId}:battlefield:control`,
      instanceId,
      from: 'battlefield',
      to: 'battlefield',
      fromOwnerSeatId: prior.controllerSeatId,
      toOwnerSeatId: card.controllerSeatId,
      card,
      hidden: false,
    })
  }
  return moves
}

function cardsById(state: GameState, cardMeta: Map<number, CardMeta>): Map<number, CardView> {
  const result = new Map<number, CardView>()
  const seats = new Set<number>([state.viewerSeatId, 0])
  state.tables.players.forEach((_player, seatId) => seats.add(seatId))
  state.tables.zones.forEach((zone) => seats.add(zone.ownerSeatId))
  const zoneTypes = [
    ZoneType.Library,
    ZoneType.Hand,
    ZoneType.Battlefield,
    ZoneType.Stack,
    ZoneType.Graveyard,
    ZoneType.Exile,
    ZoneType.Command,
    ZoneType.Sideboard,
  ]
  for (const zoneType of zoneTypes) {
    for (const seatId of seats) {
      for (const card of cardsInZone(state.tables, zoneType, seatId, state.actions, cardMeta)) {
        result.set(card.instanceId, card)
      }
    }
  }
  return result
}

type PresentationZoneRef = { zone: PresentationZone; ownerSeatId: number }

function zoneForDetail(
  annotation: AnnotationInfo,
  key: string,
  tables: GreTables,
): PresentationZoneRef | undefined {
  const zoneId = detailNumber(annotation, key)
  if (zoneId <= 0) {
    return undefined
  }
  const zone = tables.zones.get(zoneId)
  const presentation = presentationZone(zone?.type)
  return presentation ? { zone: presentation, ownerSeatId: zone?.ownerSeatId ?? 0 } : undefined
}

function zoneOwner(zone: PresentationZoneRef, card: CardView | undefined): number {
  return zone.ownerSeatId || (zone.zone === 'stack' ? 0 : (card?.controllerSeatId ?? 0))
}

function presentationZone(zoneType: number | undefined): PresentationZone | undefined {
  switch (zoneType) {
    case ZoneType.Library:
      return 'library'
    case ZoneType.Hand:
      return 'hand'
    case ZoneType.Stack:
      return 'stack'
    case ZoneType.Battlefield:
      return 'battlefield'
    case ZoneType.Graveyard:
      return 'graveyard'
    case ZoneType.Exile:
      return 'exile'
    case ZoneType.Command:
      return 'command'
    case ZoneType.Sideboard:
      return 'sideboard'
    default:
      return undefined
  }
}

function previousIdFor(
  currentId: number,
  annotatedId: number,
  previousCards: Map<number, CardView>,
  idChain: IdChain,
): number {
  if (previousCards.has(currentId)) {
    return currentId
  }
  if (previousCards.has(annotatedId)) {
    return annotatedId
  }
  return traceBack(idChain, currentId).find((id) => previousCards.has(id)) ?? currentId
}

function concealedForViewer(
  zone: PresentationZone,
  ownerSeatId: number,
  viewerSeatId: number,
): boolean {
  return (zone === 'library' || zone === 'hand') && ownerSeatId !== viewerSeatId
}

function detailNumber(annotation: AnnotationInfo, key: string): number {
  const detail = annotationDetail(annotation, key)
  const values = [
    detail?.valueInt32?.[0],
    detail?.valueUint32?.[0],
    detail?.valueInt64?.[0],
    detail?.valueUint64?.[0],
  ]
  return values.find((value) => value != null && value > 0) ?? 0
}

function dwellForHint(hint: PresentationHint): number {
  switch (hint.kind) {
    case 'zone':
      return presentationZoneDuration(hint.category)
    case 'cast':
    case 'targets':
      return presentationZoneDuration('CastSpell')
    case 'resolve':
      return Math.max(presentationZoneDuration('Resolve'), RESOLUTION_DWELL_MS)
    case 'chance':
      return RESOLUTION_DWELL_MS
    case 'damage':
      return DAMAGE_DWELL_MS
    case 'tap':
      return TAP_DWELL_MS
    case 'counter':
      return COUNTER_DWELL_MS
    case 'turn':
      return TURN_DWELL_MS
  }
}

/** Shared contract for the zone sprite and the presentation cursor hold. */
export function presentationZoneDuration(category?: string): number {
  return ZONE_DWELL_MS[category ?? ''] ?? GENERIC_ZONE_DWELL_MS
}

function detailString(annotation: AnnotationInfo, key: string): string {
  return annotationDetail(annotation, key)?.valueString?.[0] ?? ''
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  )
}

/**
 * Holds a step that taps or untaps something, and nothing else.
 *
 * Deliberately one mechanic. Tap is the smallest case there is — a rotation in
 * place, no zone change, no re-keyed identity — so it exercises the timing
 * without depending on anything else being right first.
 */
export const TAP_DWELL: DwellPolicy = {
  dwellFor(step) {
    if (!holdable(step)) {
      return 0
    }
    return tapCount(step) > 0 ? TAP_DWELL_MS : 0
  },
}
