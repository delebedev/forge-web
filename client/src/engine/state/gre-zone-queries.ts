import {
  AnnotationType,
  GameObjectType,
  ManaColor,
  ManaSpecType,
  PlayerStatus,
  Visibility,
  ZoneType,
  type AnnotationInfo,
  type Action,
  type ManaInfo,
} from '../generated/gre'
import { cardView, typeLine } from './gre-card-view'
import { DESIGNATION_TYPE_COMMANDER, DESIGNATION_TYPE_PREPARED } from './gre-constants'
import { annotationDetail, annotationDetailInt, annotationHasType } from './gre-records'
import {
  abilitySourceGrpId,
  abilitySourceName,
  objectIsPhasedOut,
  objectZoneType,
  presentationGrpId,
  presentationObject,
} from './gre-tables'
import type { GameObject, GreTables, Zone } from './gre-tables'
import type { CardMeta, CardView, FloatingMana, PlayerView, TurnView } from './gre-view-types'

/**
 * Cards in a zone on one seat's side. `inspectingSeatId` names the seat the
 * state was projected for; a face-down card private to it carries its printed face.
 */
export function cardsInZone(
  tables: GreTables,
  zoneType: number,
  viewerSeatId: number,
  actions: Action[],
  cardMeta: Map<number, CardMeta>,
  inspectingSeatId?: number,
): CardView[] {
  const ids =
    zoneType === ZoneType.Stack
      ? stackObjectIds(tables)
      : objectIdsInZone(tables, zoneType, viewerSeatId)

  return Array.from(ids)
    .map((id) => {
      const object = tables.objects.get(id)
      const source =
        object?.type === GameObjectType.Ability
          ? tables.objects.get(object.parentId ?? 0)
          : undefined
      const phasedOut = objectIsPhasedOut(id, tables)
      const view = cardView(
        presentationObject(object, tables),
        phasedOut ? [] : actions,
        cardMeta,
        abilitySourceGrpId(object, tables),
        zoneType,
      )
      if (view && phasedOut) {
        view.phasedOut = true
      }
      const printedMeta = view ? cardMeta.get(view.grpId) : undefined
      // Without loaded metadata there is no printed face to show; keep the face-down body.
      if (
        view &&
        printedMeta &&
        object?.isFacedown &&
        inspectingSeatId != null &&
        objectPrivateToViewer(object, inspectingSeatId)
      ) {
        view.hiddenFace = printedFaceView(view, printedMeta)
        view.hiddenFaceSoleViewer = object.viewers?.every((seat) => seat === inspectingSeatId)
      }
      if (view && source && object?.type === GameObjectType.Ability) {
        view.sourceCard =
          cardView(
            presentationObject(source, tables),
            [],
            cardMeta,
            undefined,
            objectZoneType(source.instanceId, tables),
          ) ?? undefined
        // An ability is named and shown by its source.
        view.name = abilitySourceName(object, tables, cardMeta) ?? view.name
        if (view.sourceCard?.detailsPending) {
          view.detailsPending = true
        }
      }
      return view
    })
    .filter((v): v is CardView => v != null)
    .filter((card) =>
      objectBelongsInView(tables.objects.get(card.instanceId)!, zoneType, viewerSeatId),
    )
}

/** The top card of `ownerSeatId`'s library, only while it is revealed to the viewer. */
export function visibleLibraryTop(
  tables: GreTables,
  ownerSeatId: number,
  viewerSeatId: number,
  actions: Action[],
  cardMeta: Map<number, CardMeta>,
): CardView | null {
  const [instanceId] = objectIdsInZone(tables, ZoneType.Library, ownerSeatId)
  const object = instanceId ? tables.objects.get(instanceId) : undefined
  if (!object) {
    return null
  }
  return objectVisibleToViewer(object, viewerSeatId)
    ? cardView(object, actions, cardMeta, undefined, ZoneType.Library)
    : null
}

export function objectVisibleToViewer(object: GameObject, viewerSeatId: number): boolean {
  return (
    object.visibility === Visibility.Public ||
    (object.visibility === Visibility.Private && object.viewers?.includes(viewerSeatId) === true)
  )
}

function objectPrivateToViewer(object: GameObject, viewerSeatId: number): boolean {
  return object.visibility === Visibility.Private && object.viewers?.includes(viewerSeatId) === true
}

/** The printed characteristics behind a face-down view, for its viewer's inspection. */
function printedFaceView(view: CardView, meta: CardMeta): CardView {
  return {
    ...view,
    faceDown: false,
    typeLine: typeLine(meta),
    powerToughness:
      meta.power || meta.toughness ? `${meta.power ?? ''}/${meta.toughness ?? ''}` : '',
    keywords: meta.keywords ?? [],
  }
}

/**
 * Hand identities require current visibility independently of retained card metadata.
 * A hand shown by an effect arrives as temporary views in the revealed zone. A view of a
 * card already readable in the hand adds nothing: the two share only the printing.
 * A view keeps the zone it was shown from; its CardRevealed row names where the card is now.
 */
export function visibleHandCards(
  tables: GreTables,
  ownerSeatId: number,
  viewerSeatId: number,
  cardMeta: Map<number, CardMeta>,
  annotations: Iterable<AnnotationInfo>,
): CardView[] {
  const reveals = [...annotations].filter((row) =>
    annotationHasType(row, AnnotationType.CardRevealed),
  )
  const inHand = (view: GameObject) => {
    const row = reveals.find((reveal) => reveal.affectedIds?.includes(view.instanceId))
    const zoneId = (row && annotationDetailInt(row, 'source_zone')) || view.zoneId
    return tables.zones.get(zoneId ?? 0)?.type === ZoneType.Hand
  }
  const readable = (zoneType: number) =>
    cardsInZone(tables, zoneType, ownerSeatId, [], cardMeta).filter(
      (card) =>
        !card.faceDown && objectVisibleToViewer(tables.objects.get(card.instanceId)!, viewerSeatId),
    )
  const hand = readable(ZoneType.Hand)
  const known = hand.map((card) => card.grpId)
  const shown = readable(ZoneType.Revealed).filter((card) => {
    const object = tables.objects.get(card.instanceId)!
    if (object.type !== GameObjectType.RevealedCard || !inHand(object)) {
      return false
    }
    const index = known.indexOf(card.grpId)
    if (index >= 0) {
      known.splice(index, 1)
    }
    return index < 0
  })
  const unread = Math.max(0, zoneCount(tables, ZoneType.Hand, ownerSeatId) - hand.length)
  return [...hand, ...shown.slice(0, unread)]
}

/**
 * One seat's cards in the shared command zone. Object membership remains the
 * authority for what is visible; commander designations narrow that list when
 * the server also publishes another public command-zone object such as an
 * emblem. A commander carries its tax from its Commander row.
 */
export function commandZoneCards(
  tables: GreTables,
  seatId: number,
  actions: Action[],
  cardMeta: Map<number, CardMeta>,
  annotations: Iterable<AnnotationInfo> = [],
): CardView[] {
  const cards = cardsInZone(tables, ZoneType.Command, seatId, actions, cardMeta)
  const rows = Array.from(annotations)
  const dungeonIds = new Set(
    rows
      .filter((annotation) => annotationHasType(annotation, AnnotationType.DungeonStatus))
      .map((annotation) => annotationDetailInt(annotation, 'CurrentDungeonZCID')),
  )
  const commanders = commanderTaxes(rows, tables)
  return commanders.size === 0
    ? cards.filter(
        (card) => card.objectType === GameObjectType.Card && !dungeonIds.has(card.instanceId),
      )
    : cards
        .filter((card) => commanders.has(card.instanceId) && !dungeonIds.has(card.instanceId))
        .map((card) => {
          const tax = commanders.get(card.instanceId)!
          return tax > 0 ? { ...card, commanderTax: tax } : card
        })
}

/** Each prepared permanent and the exiled copy of its spell, from the live Prepared rows. */
export function preparedCopies(annotations: Iterable<AnnotationInfo>): Map<number, number> {
  const copies = new Map<number, number>()
  for (const row of annotations) {
    const copy = annotationDetailInt(row, 'PreparedCopyZcid')
    if (
      row.affectorId &&
      copy &&
      annotationHasType(row, AnnotationType.Designation) &&
      annotationDetailInt(row, 'DesignationType') === DESIGNATION_TYPE_PREPARED
    ) {
      copies.set(row.affectorId, copy)
    }
  }
  return copies
}

/** Whether either seat has a Commander designation row: a Commander game. */
export function hasCommanderRows(annotations: Iterable<AnnotationInfo>): boolean {
  for (const annotation of annotations) {
    if (
      annotationHasType(annotation, AnnotationType.Designation) &&
      annotationDetailInt(annotation, 'DesignationType') === DESIGNATION_TYPE_COMMANDER
    ) {
      return true
    }
  }
  return false
}

/** Commander objects and their tax, from object-targeted Commander rows. The
 * engine also emits player rows with the seat in affectedIds, so low seat ids
 * are excluded while object rows keep their card iid. `CostIncrease` is the
 * generic mana the next cast from the command zone adds (CR 903.8). */
export function commanderTaxes(
  annotations: Iterable<AnnotationInfo>,
  tables: GreTables,
): Map<number, number> {
  const taxes = new Map<number, number>()
  for (const annotation of annotations) {
    if (!annotationHasType(annotation, AnnotationType.Designation)) {
      continue
    }
    if (annotationDetailInt(annotation, 'DesignationType') !== DESIGNATION_TYPE_COMMANDER) {
      continue
    }
    for (const id of annotation.affectedIds ?? []) {
      if (tables.objects.has(id)) {
        taxes.set(id, annotationDetailInt(annotation, 'CostIncrease'))
      }
    }
  }
  return taxes
}

export function zoneCount(tables: GreTables, zoneType: number, seatId: number): number {
  return objectIdsInZone(tables, zoneType, seatId).size
}

// Match the tabletop's visible top. A lower ability becoming readable again
// deserves time, but must not play another creation sound.
export function stackAbilityChange(before: GreTables, after: GreTables) {
  const top = (tables: GreTables, ids: Set<number>) => {
    for (const id of ids) {
      const object = tables.objects.get(id)
      if (object && object.type !== GameObjectType.TriggerHolder) {
        return id
      }
    }
    return undefined
  }
  const id = top(after, stackObjectIds(after))
  if (id == null || after.objects.get(id)?.type !== GameObjectType.Ability) {
    return
  }
  const prior = stackObjectIds(before)
  if (!prior.has(id) || before.objects.get(id)?.type !== GameObjectType.Ability) {
    return 'entered'
  }
  return top(before, prior) !== id ? 'promoted' : undefined
}

export function stackEntryCount(tables: GreTables): number {
  return stackObjectIds(tables).size
}

export function stackObjectIds(tables: GreTables): Set<number> {
  const listed = objectIdsInZone(tables, ZoneType.Stack, 0)
  if (tables.stackAbilityOrder?.length === 0) {
    return listed
  }
  const listedInAnyZone = new Set(
    Array.from(tables.zones.values()).flatMap((zone) => zone.objectInstanceIds),
  )
  const stackZoneIds = new Set(
    Array.from(tables.zones.values())
      .filter((zone) => zone.type === ZoneType.Stack)
      .map((zone) => zone.zoneId),
  )
  // An ability's own zone id keeps it observable when the incremental stack
  // row trails it. Any explicit zone membership wins over that fallback.
  const fallback = new Set<number>()
  for (const id of tables.stackAbilityOrder ?? tables.objects.keys()) {
    const object = tables.objects.get(id)
    if (
      object?.type === GameObjectType.Ability &&
      stackZoneIds.has(object.zoneId ?? 0) &&
      !listedInAnyZone.has(object.instanceId) &&
      !listed.has(object.instanceId)
    ) {
      fallback.add(object.instanceId)
    }
  }
  return new Set([...fallback, ...listed])
}

/**
 * Zone membership selects view candidates; ordinary object zoneId updates may lag.
 * Phasing changes object state while preserving battlefield membership and identity.
 */
function objectIdsInZone(tables: GreTables, zoneType: number, seatId: number): Set<number> {
  const zoneIds = new Set(
    Array.from(tables.zones.values())
      .filter((z) => zoneBelongsInView(z, zoneType, seatId))
      .map((z) => z.zoneId),
  )
  const ids = new Set<number>()
  for (const zone of tables.zones.values()) {
    if (!zoneIds.has(zone.zoneId)) {
      continue
    }
    for (const id of zone.objectInstanceIds) {
      const object = tables.objects.get(id)
      if (object && !objectBelongsInView(object, zoneType, seatId)) {
        continue
      }
      ids.add(id)
    }
  }
  return ids
}

const MANA_DOES_NOT_EMPTY = 'ManaSpecType_DoesNotEmpty'

export function playerViews(
  tables: GreTables,
  viewerSeatId: number,
  turn: TurnView,
  cardMeta: Map<number, CardMeta>,
  annotations: Iterable<AnnotationInfo>,
): PlayerView[] {
  const persistentMana = new Set<string>()
  for (const annotation of annotations) {
    if (
      annotationHasType(annotation, AnnotationType.ManaDetails) &&
      annotationDetail(annotation, MANA_DOES_NOT_EMPTY)
    ) {
      for (const manaId of annotation.affectedIds ?? []) {
        persistentMana.add(`${annotation.affectorId}:${manaId}`)
      }
    }
  }

  const seatIds = new Set<number>([viewerSeatId])
  tables.players.forEach((_player, seatId) => seatIds.add(seatId))
  tables.zones.forEach((zone) => {
    if (zone.ownerSeatId > 0) {
      seatIds.add(zone.ownerSeatId)
    }
  })

  return Array.from(seatIds)
    .sort((a, b) => a - b)
    .map((seatId) => {
      const player = tables.players.get(seatId)
      return {
        seatId,
        teamId: player?.teamId ?? seatId,
        ...(player?.status === PlayerStatus.Removed && { eliminated: true }),
        lifeTotal: player?.lifeTotal ?? 0,
        manaPool: floatingMana(
          player?.manaPool ?? [],
          tables,
          viewerSeatId,
          cardMeta,
          persistentMana,
        ),
        startingLifeTotal: player?.startingLifeTotal ?? 0,
        handCount: zoneCount(tables, ZoneType.Hand, seatId),
        libraryCount: zoneCount(tables, ZoneType.Library, seatId),
        graveyardCount: zoneCount(tables, ZoneType.Graveyard, seatId),
        exileCount: zoneCount(tables, ZoneType.Exile, seatId),
        isViewer: seatId === viewerSeatId,
        hasPriority: seatId === turn.prioritySeatId,
        isActive: seatId === turn.activeSeatId,
      }
    })
}

function floatingMana(
  pool: ManaInfo[],
  tables: GreTables,
  viewerSeatId: number,
  cardMeta: Map<number, CardMeta>,
  persistentMana: ReadonlySet<string>,
): FloatingMana[] {
  const occurrences = new Map<string, number>()
  return pool.flatMap(
    ({ manaId, color = ManaColor.None, count, srcInstanceId, abilityGrpId, specs = [] }) => {
      if (!count || count < 0) {
        return []
      }
      // A pool update can reallocate manaId as preceding entries are spent.
      const riders = specs.map(({ type }) => type ?? ManaSpecType.None).sort((a, b) => a - b)
      const fallback = srcInstanceId || abilityGrpId ? 0 : (manaId ?? 0)
      const identity = [
        srcInstanceId ?? 0,
        abilityGrpId ?? 0,
        color,
        riders.join(','),
        fallback,
      ].join(':')
      const occurrence = occurrences.get(identity) ?? 0
      occurrences.set(identity, occurrence + 1)
      const source = tables.objects.get(srcInstanceId ?? 0)
      const sourceName =
        source &&
        !source.isFacedown &&
        objectVisibleToViewer(source, viewerSeatId) &&
        objectZoneType(source.instanceId, tables) > 0
          ? cardMeta.get(presentationGrpId(source, tables))?.name
          : undefined
      return [
        {
          key: `${identity}:${occurrence}`,
          color,
          count,
          sourceName: sourceName ?? undefined,
          persistent:
            specs.some(({ type }) => type === ManaSpecType.DoesNotEmpty) ||
            persistentMana.has(`${srcInstanceId}:${manaId}`),
          restricted: specs.some(({ type }) => type === ManaSpecType.Restricted),
        },
      ]
    },
  )
}

/** The seat whose side of the battlefield a permanent sits on: its controller, else its owner. */
export function battlefieldSeat(object: GameObject): number | undefined {
  return object.controllerSeatId ?? object.ownerSeatId
}

function objectBelongsInView(object: GameObject, zoneType: number, viewerSeatId: number): boolean {
  if (zoneType === ZoneType.Stack) {
    return true
  }
  if (zoneType === ZoneType.Command) {
    return object.controllerSeatId === viewerSeatId || object.ownerSeatId === viewerSeatId
  }
  if (zoneType === ZoneType.Battlefield) {
    return battlefieldSeat(object) === viewerSeatId
  }
  if (zoneType === ZoneType.Graveyard || zoneType === ZoneType.Exile) {
    return object.controllerSeatId === viewerSeatId || object.ownerSeatId === viewerSeatId
  }
  return true
}

function zoneBelongsInView(zone: Zone, zoneType: number, seatId: number): boolean {
  if (zone.type !== zoneType) {
    return false
  }
  if (zoneType === ZoneType.Command) {
    return zone.ownerSeatId === 0 || zone.ownerSeatId === seatId
  }
  return (
    zone.ownerSeatId === seatId ||
    (zone.ownerSeatId === 0 &&
      (zoneType === ZoneType.Battlefield ||
        zoneType === ZoneType.Graveyard ||
        zoneType === ZoneType.Exile))
  )
}
