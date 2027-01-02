import {
  ActionType,
  AnnotationType,
  GameObjectType,
  StaticList,
  Visibility,
  ZoneType,
  type AnnotationInfo,
} from '../generated/gre'
import type { GameState } from './gre-accumulator'
import { EMPTY_ID_CHAIN, processIdChanges, resolveId, type IdChain } from './gre-id-chain'
import {
  annotationDetail,
  annotationDetailInt,
  annotationHasType,
  annotationVisibleToViewer,
} from './gre-records'
import { DESIGNATION_TYPE_MONARCH } from './gre-constants'
import { staticChoiceLabel } from './gre-candidates'
import { abilitySourceGrpId, objectZoneType, presentationGrpId, type Zone } from './gre-tables'
import { objectVisibleToViewer } from './gre-zone-queries'

export type CardReference = { grpId: number }
type ActionVerb = 'Cast' | 'Play' | 'Activate'
type EventRecipient = { seatId: number } | { card: CardReference | null }
type TransferZone = Pick<Zone, 'type' | 'ownerSeatId'>
type DamageFact = { sourceId: number; affectedIds: number[]; amount: number }
/** One die or coin, with its final result. A die keeps the number it showed beside the one that counts. */
export type Chance = { sourceId: number; seatId: number } & (
  { sides: number; natural: number; result: number; ignored: boolean } | { won: boolean }
)
type LifeFact = { seatId: number; amount: number; source: CardReference | null }
type TransferIdentity = { zoneId: number; card: CardReference }
export type DamageEvent = DamageFact & {
  kind: 'damage'
  source: CardReference | null
  recipients: EventRecipient[]
}
type LifeEvent = {
  kind: 'life'
  seatId: number
  before: number
  after: number
  source: CardReference | null
}

export type GameEvent =
  | { kind: 'action'; seatId: number; verb: ActionVerb; card: CardReference | null }
  | DamageEvent
  | {
      kind: 'transfer'
      category: string
      publicPutIntoLibrary: boolean
      from: TransferZone | undefined
      to: TransferZone | undefined
      card: CardReference | null
    }
  | { kind: 'reveal'; source: CardReference | null; cards: CardReference[] }
  | { kind: 'look'; card: CardReference }
  | LifeEvent
  | ChoiceEvent
  | { kind: 'chance'; chance: Chance; source: CardReference | null }
  | { kind: 'scheme'; seatId: number; card: CardReference }
  | { kind: 'monarch'; seatId: number }

/**
 * What a player chose for one effect, from its `ChoiceResult` rows: objects, or named values such
 * as a creature type, a color or a number. Empty when nothing was chosen.
 */
type ChoiceEvent = {
  kind: 'choice'
  seatId: number
  source: CardReference | null
  chosen: Array<CardReference | string | null>
  random?: boolean
}

const CAST_ACTIONS = new Set<number>([
  ActionType.Cast,
  ActionType.CastLeft,
  ActionType.CastRight,
  ActionType.CastAdventure,
  ActionType.CastMdfc,
  ActionType.CastPrototype,
  ActionType.CastLeftRoom,
  ActionType.CastRightRoom,
  ActionType.CastOmen,
])
const PLAY_ACTIONS = new Set<number>([ActionType.Play, ActionType.PlayMdfc])

/**
 * The named value of a `ChoiceResult` row, undefined for an object row and null for a value with no
 * name to show. `Choice_Domain` names a static list, or is the string `number` for a chosen number;
 * a row with `Choice_Options` and no domain is a number chosen at random.
 */
function namedChoice(
  annotation: AnnotationInfo,
): { kind: 'named' | 'random'; value: CardReference | string } | null | undefined {
  const domain = annotationDetail(annotation, 'Choice_Domain')
  const value = annotationDetailInt(annotation, 'Choice_Value')
  if (domain?.valueString?.[0] === 'number') {
    return { kind: 'named', value: String(value) }
  }
  const list = domain?.valueInt32?.[0]
  if (list == null) {
    return annotationDetail(annotation, 'Choice_Options')
      ? { kind: 'random', value: String(value) }
      : undefined
  }
  if (list === StaticList.CardNames) {
    return { kind: 'named', value: { grpId: value } }
  }
  const label = staticChoiceLabel(value, list, new Map())
  return label === 'Option' ? null : { kind: 'named', value: label }
}

export function actionVerb(actionType: number): ActionVerb | null {
  return CAST_ACTIONS.has(actionType)
    ? 'Cast'
    : PLAY_ACTIONS.has(actionType)
      ? 'Play'
      : actionType === ActionType.Activate
        ? 'Activate'
        : null
}

export function damageFact(annotation: AnnotationInfo): DamageFact | null {
  if (!annotationHasType(annotation, AnnotationType.DamageDealt)) {
    return null
  }
  return {
    sourceId: annotation.affectorId ?? 0,
    affectedIds: (annotation.affectedIds ?? []).filter((id) => id > 0),
    amount: annotationDetailInt(annotation, 'damage'),
  }
}

export function chanceFact(annotation: AnnotationInfo): Chance | null {
  const owner = { sourceId: annotation.affectorId ?? 0, seatId: annotation.affectedIds?.[0] ?? 0 }
  if (annotationHasType(annotation, AnnotationType.DieRoll)) {
    return {
      ...owner,
      sides: annotationDetailInt(annotation, 'Faces'),
      natural: annotationDetailInt(annotation, 'NaturalResult'),
      result: annotationDetailInt(annotation, 'Result'),
      ignored: annotationDetail(annotation, 'Ignored')?.valueString?.[0] === 'TRUE',
    }
  }
  if (annotationHasType(annotation, AnnotationType.CoinFlip)) {
    return { ...owner, won: annotationDetailInt(annotation, 'CoinFlipResult') === 1 }
  }
  return null
}

function cardReference(grpId: number | undefined): CardReference | null {
  return grpId && grpId > 0 ? { grpId } : null
}

/** Gate the visible definition before any event can retain it for later metadata lookup. */
function visibleCard(state: GameState, id: number, other?: GameState): CardReference | null {
  const object = state.tables.objects.get(id)
  if (!object || object.isFacedown || !objectVisibleToViewer(object, state.viewerSeatId)) {
    return null
  }
  if (object.type === GameObjectType.Ability) {
    const parentId = object.parentId ?? 0
    const parentTables = state.tables.objects.has(parentId)
      ? state.tables
      : (other?.tables ?? state.tables)
    const parent = parentTables.objects.get(parentId)
    if (
      parent &&
      (parent.type === GameObjectType.Ability ||
        parent.isFacedown ||
        !objectVisibleToViewer(parent, state.viewerSeatId))
    ) {
      return null
    }
    return cardReference(object.objectSourceGrpId || abilitySourceGrpId(object, parentTables))
  }
  return cardReference(presentationGrpId(object, state.tables))
}

const PUBLIC_ZONES: ReadonlySet<ZoneType> = new Set([
  ZoneType.Battlefield,
  ZoneType.Graveyard,
  ZoneType.Exile,
])

/**
 * An effect put a card everyone saw into a library. A commander shown there while its owner
 * chooses a zone is a `Put` with no affector and has not moved yet.
 */
export function isPublicPutIntoLibrary(
  annotation: AnnotationInfo,
  from: Zone | undefined,
  to: Zone | undefined,
): boolean {
  return (
    annotationDetail(annotation, 'category')?.valueString?.[0] === 'Put' &&
    Boolean(annotation.affectorId) &&
    to?.type === ZoneType.Library &&
    from != null &&
    PUBLIC_ZONES.has(from.type)
  )
}

export function viewerAnnotations(state: GameState, rows = state.annotations): AnnotationInfo[] {
  const seen = new Set<number | string>()
  return rows.filter((annotation) => {
    if (!annotationVisibleToViewer(annotation, state.viewerSeatId)) {
      return false
    }
    const key = annotation.id || JSON.stringify(annotation)
    if (seen.has(key)) {
      return false
    }
    seen.add(key)
    return true
  })
}

function transferCard(
  previous: GameState,
  frameIds: IdChain,
  id: number,
  from: Zone | undefined,
  priorTransfers: Map<number, TransferIdentity>,
): CardReference | null {
  const originId = frameIds.backward.get(id) ?? id
  const origin = previous.tables.objects.get(originId)
  // The predecessor's zone and public visibility independently establish what
  // the viewer knew before the move. Older links may cross hidden zones.
  const priorPublic =
    from &&
    origin?.visibility === Visibility.Public &&
    (from.objectInstanceIds.includes(originId) || origin.zoneId === from.zoneId)
      ? visibleCard(previous, originId)
      : null
  // A multi-move frame can publish the intermediate object at its exact id.
  const priorTransfer = priorTransfers.get(originId)
  return (
    priorPublic ??
    (priorTransfer && priorTransfer.zoneId === from?.zoneId ? priorTransfer.card : null)
  )
}

function transferZone(zone: Zone | undefined): TransferZone | undefined {
  return zone && { type: zone.type, ownerSeatId: zone.ownerSeatId }
}

/** Project the transient events at one incremental state boundary. */
export function projectGameEvents(previous: GameState, state: GameState): GameEvent[] {
  const events: GameEvent[] = []
  const lifeFacts: LifeFact[] = []
  const priorTransfers = new Map<number, TransferIdentity>()
  const annotations = viewerAnnotations(state)
  const frameIds = processIdChanges(EMPTY_ID_CHAIN, annotations)
  const abilitySources = new Map<number, number>()
  for (const annotation of annotations) {
    if (
      annotationHasType(annotation, AnnotationType.AbilityInstanceCreated) ||
      annotationHasType(annotation, AnnotationType.AbilityInstanceDeleted)
    ) {
      const abilityId = annotation.affectedIds?.[0]
      if (abilityId && annotation.affectorId) {
        abilitySources.set(abilityId, annotation.affectorId)
      }
    }
  }
  const eventCard = (id: number) =>
    visibleCard(state, id, previous) ??
    visibleCard(previous, id, state) ??
    visibleCard(state, resolveId(frameIds, id), previous)
  // A hit names the old battlefield instance, which can be retained in Limbo after a lethal hit.
  const damageCard = (id: number) =>
    (previous.tables.copyDefinitions?.has(id) &&
    objectZoneType(id, state.tables) !== ZoneType.Battlefield
      ? visibleCard(previous, id)
      : null) ?? eventCard(id)
  const sourceCard = (id: number, card = eventCard) => card(id) ?? card(abilitySources.get(id) ?? 0)
  const choices = new Map<string, ChoiceEvent>()
  for (const annotation of annotations) {
    const affector = annotation.affectorId ?? 0
    const affected = annotation.affectedIds ?? []
    if (
      annotationHasType(annotation, AnnotationType.SyntheticEvent) &&
      annotationDetailInt(annotation, 'type') === 1000
    ) {
      const card = cardReference(annotationDetailInt(annotation, 'grp_id'))
      if (card && affector) {
        events.push({ kind: 'scheme', seatId: affector, card })
      }
      continue
    }
    if (annotationHasType(annotation, AnnotationType.RevealedCardCreated)) {
      // A private look names a temporary view, not the face-down permanent.
      for (const id of affected) {
        const view = state.tables.objects.get(id)
        if (
          view?.type === GameObjectType.RevealedCard &&
          view.visibility === Visibility.Private &&
          state.tables.zones.get(view.zoneId ?? 0)?.type === ZoneType.Battlefield
        ) {
          const card = visibleCard(state, id)
          if (card) {
            events.push({ kind: 'look', card })
          }
        }
      }
      continue
    }
    if (annotationHasType(annotation, AnnotationType.ChoiceResult)) {
      const seatId = affected[0] ?? 0
      const named = namedChoice(annotation)
      if (seatId && named !== null) {
        // Objects and named values of one effect are separate lines.
        const key = `${affector}:${seatId}:${named === undefined ? 'object' : named.kind}`
        let choice = choices.get(key)
        if (!choice) {
          choice = { kind: 'choice', seatId, source: sourceCard(affector), chosen: [] }
          if (named?.kind === 'random') {
            choice.random = true
          }
          choices.set(key, choice)
          events.push(choice)
        }
        const value = annotationDetailInt(annotation, 'Choice_Value')
        if (named) {
          choice.chosen.push(named.value)
        } else if (value > 0) {
          choice.chosen.push(eventCard(value))
        }
      }
      continue
    }
    if (
      annotationHasType(annotation, AnnotationType.GainDesignation) &&
      annotationDetailInt(annotation, 'DesignationType') === DESIGNATION_TYPE_MONARCH &&
      affected[0]
    ) {
      events.push({ kind: 'monarch', seatId: affected[0] })
      continue
    }
    if (annotationHasType(annotation, AnnotationType.UserActionTaken)) {
      const verb = actionVerb(annotationDetailInt(annotation, 'actionType'))
      if (verb) {
        const id = affected[0] ?? 0
        events.push({
          kind: 'action',
          seatId: affector,
          verb,
          card: visibleCard(
            state,
            state.tables.objects.has(id) ? id : resolveId(frameIds, id),
            previous,
          ),
        })
      }
      continue
    }
    const chance = chanceFact(annotation)
    if (chance) {
      events.push({ kind: 'chance', chance, source: sourceCard(chance.sourceId) })
      continue
    }
    const damage = damageFact(annotation)
    if (damage && damage.amount > 0) {
      events.push({
        kind: 'damage',
        ...damage,
        source: sourceCard(damage.sourceId, damageCard),
        recipients: damage.affectedIds.map((id) =>
          state.tables.players.has(id) ? { seatId: id } : { card: damageCard(id) },
        ),
      })
    } else if (annotationHasType(annotation, AnnotationType.ZoneTransfer)) {
      const category = annotationDetail(annotation, 'category')?.valueString?.[0] ?? ''
      const fromId = annotationDetailInt(annotation, 'zone_src')
      const from = previous.tables.zones.get(fromId) ?? state.tables.zones.get(fromId)
      const to = state.tables.zones.get(annotationDetailInt(annotation, 'zone_dest'))
      for (const id of affected) {
        const visible = visibleCard(state, id, previous)
        const card = visible ?? transferCard(previous, frameIds, id, from, priorTransfers)
        if (to && visible) {
          priorTransfers.set(id, { zoneId: to.zoneId, card: visible })
        }
        events.push({
          kind: 'transfer',
          category,
          publicPutIntoLibrary: isPublicPutIntoLibrary(annotation, from, to),
          from: transferZone(from),
          to: transferZone(to),
          card,
        })
      }
    } else if (annotationHasType(annotation, AnnotationType.ModifiedLife)) {
      const amount = annotationDetailInt(annotation, 'life')
      const seatId = affected[0]
      if (seatId && amount) {
        lifeFacts.push({ seatId, amount, source: sourceCard(affector) })
      }
    }
  }
  events.push(...lifeChanges(previous, state, lifeFacts, events))
  for (const { source, cards } of publicReveals(previous, state)) {
    events.push({ kind: 'reveal', source: sourceCard(source), cards })
  }
  return events
}

/** CardRevealed names a temporary view. Never follow the card into a private zone. */
function publicReveals(previous: GameState, state: GameState) {
  const groups = new Map<string, { source: number; cards: CardReference[] }>()
  if (previous.persistentAnnotations !== state.persistentAnnotations) {
    const fresh = Array.from(state.persistentAnnotations.values()).filter(
      (row) =>
        annotationHasType(row, AnnotationType.CardRevealed) &&
        !previous.persistentAnnotations.has(row.id ?? 0),
    )
    // A companion in hand has a standing view, so the view alone does not show an earlier reveal.
    const known = new Set(
      Array.from(previous.persistentAnnotations.values())
        .filter((row) => annotationHasType(row, AnnotationType.CardRevealed))
        .map((row) => (row.affectedIds?.[0] ?? 0) + ':' + (row.affectorId ?? 0)),
    )
    const seen = new Set<number>()
    for (const row of viewerAnnotations(state, fresh)) {
      const id = row.affectedIds?.[0] ?? 0
      if (seen.has(id) || known.has(id + ':' + (row.affectorId ?? 0))) {
        continue
      }
      const view = state.tables.objects.get(id)
      if (view?.type !== GameObjectType.RevealedCard || view.visibility !== Visibility.Public) {
        continue
      }
      const card = visibleCard(state, id)
      if (!card) {
        continue
      }
      seen.add(id)
      const source = row.affectorId ?? 0
      const key = source + ':' + view.ownerSeatId
      const group = groups.get(key) ?? { source, cards: [] }
      group.cards.push(card)
      groups.set(key, group)
    }
  }
  return groups.values()
}

function lifeChanges(
  previous: GameState,
  state: GameState,
  facts: LifeFact[],
  events: GameEvent[],
): LifeEvent[] {
  const changes: LifeEvent[] = []
  const runningTotals = new Map<number, number>()
  for (const [seatId, player] of state.tables.players) {
    const before = previous.tables.players.get(seatId)?.lifeTotal
    const after = player.lifeTotal
    if (before == null || after == null) {
      continue
    }
    const recordedChange = facts
      .filter((fact) => fact.seatId === seatId)
      .reduce((total, fact) => total + fact.amount, 0)
    if (before + recordedChange === after) {
      runningTotals.set(seatId, before)
    } else if (before !== after) {
      changes.push({ kind: 'life', seatId, before, after, source: null })
    }
  }
  const damagedSeats = new Set(
    events.flatMap((event) => (event.kind === 'damage' ? event.affectedIds : [])),
  )
  for (const { seatId, amount, source } of facts) {
    const before = runningTotals.get(seatId)
    if (before == null) {
      continue
    }
    const after = before + amount
    runningTotals.set(seatId, after)
    // Damage has its own source-by-recipient entries. A life-loss row can
    // aggregate several of those sources into one total change.
    changes.push({
      kind: 'life',
      seatId,
      before,
      after,
      source: amount < 0 && damagedSeats.has(seatId) ? null : source,
    })
  }
  return changes
}
