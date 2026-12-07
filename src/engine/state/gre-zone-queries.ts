import { AnnotationType, GameObjectType, Visibility, ZoneType } from '../generated/gre'
import { cardView, typeLine } from './gre-card-view'
import { DESIGNATION_TYPE_COMMANDER } from './gre-constants'
import { annotationDetailInt, annotationHasType, asArray, asNumber } from './gre-records'
import type { ProtoObject } from './gre-records'
import { abilitySourceGrpId, objectIsPhasedOut, objectZoneType } from './gre-tables'
import type { Action, GameObject, GreTables, Zone } from './gre-tables'
import type { CardMeta, CardView, PlayerView, TurnView } from './gre-view-types'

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
        object,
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
          cardView(source, [], cardMeta, undefined, objectZoneType(source.instanceId, tables)) ??
          undefined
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

function objectVisibleToViewer(object: GameObject, viewerSeatId: number): boolean {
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

/** Hand identities require current visibility independently of retained card metadata. */
export function visibleHandCards(
  tables: GreTables,
  ownerSeatId: number,
  viewerSeatId: number,
  cardMeta: Map<number, CardMeta>,
): CardView[] {
  return cardsInZone(tables, ZoneType.Hand, ownerSeatId, [], cardMeta).filter(
    (card) =>
      !card.faceDown && objectVisibleToViewer(tables.objects.get(card.instanceId)!, viewerSeatId),
  )
}

/**
 * The command zone is shared by both seats. Object membership remains the
 * authority for what is visible; commander designations narrow that list when
 * the server also publishes another public command-zone object such as an
 * emblem.
 */
export function commandZoneCards(
  tables: GreTables,
  viewerSeatId: number,
  actions: Action[],
  cardMeta: Map<number, CardMeta>,
  annotations: Iterable<ProtoObject> = [],
): CardView[] {
  const cards = cardsInZone(tables, ZoneType.Command, viewerSeatId, actions, cardMeta)
  const rows = Array.from(annotations)
  const dungeonIds = new Set(
    rows
      .filter((annotation) => annotationHasType(annotation, 86, 'DungeonStatus'))
      .map((annotation) => annotationDetailInt(annotation, 'CurrentDungeonZCID')),
  )
  const commanderIds = commanderObjectInstanceIds(rows)
  return commanderIds.size === 0
    ? cards.filter(
        (card) => card.objectType === GameObjectType.Card && !dungeonIds.has(card.instanceId),
      )
    : cards.filter((card) => commanderIds.has(card.instanceId) && !dungeonIds.has(card.instanceId))
}

/** Object-targeted Commander rows identify the card through affectedIds. The
 * engine emits player rows with the seat in affectedIds, so low seat ids are
 * excluded while object rows retain their card iid. */
export function commanderObjectInstanceIds(annotations: Iterable<ProtoObject>): Set<number> {
  const ids = new Set<number>()
  for (const annotation of annotations) {
    if (!annotationHasType(annotation, AnnotationType.Designation, 'Designation')) {
      continue
    }
    if (annotationDetailInt(annotation, 'DesignationType') !== DESIGNATION_TYPE_COMMANDER) {
      continue
    }
    for (const id of asArray(annotation['affectedIds']).map(asNumber)) {
      if (id > 2) {
        ids.add(id)
      }
    }
  }
  return ids
}

export function zoneCount(tables: GreTables, zoneType: number, seatId: number): number {
  return objectIdsInZone(tables, zoneType, seatId).size
}

export function stackEntryCount(tables: GreTables): number {
  return stackObjectIds(tables).size
}

function stackObjectIds(tables: GreTables): Set<number> {
  const listed = objectIdsInZone(tables, ZoneType.Stack, 0)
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

export function playerViews(tables: GreTables, viewerSeatId: number, turn: TurnView): PlayerView[] {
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
        lifeTotal: player?.lifeTotal ?? 0,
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

function objectBelongsInView(object: GameObject, zoneType: number, viewerSeatId: number): boolean {
  if (zoneType === ZoneType.Stack) {
    return true
  }
  if (zoneType === ZoneType.Command) {
    return object.controllerSeatId === viewerSeatId || object.ownerSeatId === viewerSeatId
  }
  if (zoneType === ZoneType.Battlefield) {
    return (object.controllerSeatId ?? object.ownerSeatId) === viewerSeatId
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
