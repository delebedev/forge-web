import {
  AnnotationType,
  GameObjectType,
  GameStateType,
  Visibility,
  ParameterType,
  type Prompt,
  ZoneType,
  type GameObjectInfo,
  type GameStateMessage,
  type PlayerInfo,
} from '../generated/gre'
import { PHASED_OUT_ZONE_ID } from './gre-constants'
import { annotationHasType } from './gre-records'
import type { CardMeta, ObjectId } from './gre-view-types'

export type Zone = {
  zoneId: number
  type: ZoneType
  ownerSeatId: number
  objectInstanceIds: number[]
}

export type GameObject = GameObjectInfo & { instanceId: number }

export type GreTables = {
  objects: Map<ObjectId, GameObject>
  zones: Map<number, Zone>
  players: Map<number, PlayerInfo>
  /** Presentation only. Raw game objects and action identities still identify the original card. */
  copyDefinitions?: ReadonlyMap<ObjectId, number>
  /** Pending unlisted stack abilities in observed top-first batch order. */
  stackAbilityOrder?: number[]
}

export function objectGrpId(instanceId: number, tables: GreTables): number {
  return tables.objects.get(instanceId)?.grpId ?? 0
}

export function presentationGrpId(object: GameObject | undefined, tables: GreTables): number {
  return object ? (tables.copyDefinitions?.get(object.instanceId) ?? object.grpId ?? 0) : 0
}

/** A view-local projection; callers that bind choices or count cards must keep the original object. */
export function presentationObject(
  object: GameObject | undefined,
  tables: GreTables,
): GameObject | undefined {
  if (!object) {
    return undefined
  }
  const copied = tables.copyDefinitions?.get(object.instanceId)
  return copied ? { ...object, grpId: copied } : object
}

/** The whole Room. One of its halves links only the other half. */
export function isRoom(meta: CardMeta | undefined): boolean {
  return (
    meta?.subtypes?.split(/\s+/).includes('Room') === true && meta.linkedFaceGrpIds?.length === 2
  )
}

/** The card an object's title names, or 0. A title ID is the ID of the card with that name. */
export function nameGrpId(object: GameObject): number {
  return object.isFacedown || object.type === GameObjectType.Emblem ? 0 : (object.name ?? 0)
}

/**
 * The name of a {@link presentationObject}: that of the definition it shows, or its new one while
 * an effect renames it. Every object sends a title, so only one that is not its definition's own
 * is a new name. A Room's title names its open door.
 */
export function objectName(
  object: GameObject | undefined,
  cardMeta: ReadonlyMap<number, CardMeta>,
): string | undefined {
  const shown = cardMeta.get(object?.grpId ?? 0)
  const title = object ? nameGrpId(object) : 0
  const renamed = title > 0 && shown?.titleId && title !== shown.titleId && !isRoom(shown)
  return (renamed && cardMeta.get(title)?.name) || (shown?.name ?? undefined)
}

/**
 * Whether an offer describes the face its object shows, rather than another one. A face-down card
 * shows no face of its own.
 */
export function offersShownFace(
  offer: { grpId?: number },
  object: GameObject,
  tables: GreTables,
): boolean {
  return (
    !offer.grpId ||
    (!object.isFacedown &&
      (offer.grpId === object.grpId || offer.grpId === presentationGrpId(object, tables)))
  )
}

/** The name of a {@link presentationObject} as an effect's source; an emblem has its creator's. */
export function sourceName(
  object: GameObject | undefined,
  cardMeta: ReadonlyMap<number, CardMeta>,
): string | undefined {
  if (object?.type === GameObjectType.Emblem) {
    const name = cardMeta.get(object.objectSourceGrpId ?? 0)?.name
    return name ? `${name} emblem` : undefined
  }
  return objectName(object, cardMeta)
}

export function objectLabel(
  instanceId: number,
  tables: GreTables,
  cardMeta: Map<number, CardMeta>,
  fallback?: string,
): string {
  const object = tables.objects.get(instanceId)
  return (
    sourceName(presentationObject(object, tables), cardMeta) ??
    (object?.type === GameObjectType.Emblem ? 'Emblem' : undefined) ??
    fallback ??
    (object?.type === 3 ? 'Ability' : 'Card')
  )
}

/**
 * The definition naming an ability's source: an emblem parent's creator (the emblem's own grpId has
 * no card metadata), otherwise the parent's current definition, or the ability's own `objectSourceGrpId`
 * when it has no parent. Undefined for an object that is not an ability.
 */
export function abilitySourceGrpId(
  ability: GameObject | undefined,
  tables: GreTables,
): number | undefined {
  if (ability?.type !== GameObjectType.Ability) {
    return undefined
  }
  const source = tables.objects.get(ability.parentId ?? 0)
  if (!source) {
    return ability.objectSourceGrpId
  }
  if (source.type === GameObjectType.Emblem) {
    return source.objectSourceGrpId
  }
  return tables.copyDefinitions?.get(source.instanceId) ?? source.grpId
}

/** The name of the card an ability comes from, as {@link abilitySourceGrpId} finds it. */
export function abilitySourceName(
  ability: GameObject | undefined,
  tables: GreTables,
  cardMeta: ReadonlyMap<number, CardMeta>,
): string | undefined {
  const source = tables.objects.get(ability?.parentId ?? 0)
  return source && source.type !== GameObjectType.Emblem
    ? objectName(presentationObject(source, tables), cardMeta)
    : (cardMeta.get(abilitySourceGrpId(ability, tables) ?? 0)?.name ?? undefined)
}

export function objectVisibleToViewer(object: GameObject, viewerSeatId: number): boolean {
  return (
    object.visibility === Visibility.Public ||
    (object.visibility === Visibility.Private && object.viewers?.includes(viewerSeatId) === true)
  )
}

export function visiblePromptObject(
  object: GameObject | undefined,
  tables: GreTables,
  viewerSeatId: number,
): GameObject | undefined {
  if (!object || object.isFacedown) {
    return undefined
  }
  const zoneType =
    tables.zones.get(object.zoneId ?? 0)?.type ?? objectZoneType(object.instanceId, tables)
  if (object.visibility == null) {
    // Older frames may omit visibility for objects in public zones.
    return zoneType === ZoneType.Hand ||
      zoneType === ZoneType.Library ||
      zoneType === ZoneType.Sideboard
      ? undefined
      : object
  }
  return objectVisibleToViewer(object, viewerSeatId) ? object : undefined
}

/** Only for questions whose first CardId names the source. Later ones can be counts. */
export function promptCardId(prompt?: Prompt) {
  const first = prompt?.parameters?.[0]
  return first?.parameterName === 'CardId' && first.type === ParameterType.Number
    ? first.numberValue
    : undefined
}

/** The card a request names as its source, or nothing when that card is unknown to the viewer. */
export function requestSource(
  sourceId: number | undefined,
  tables: GreTables,
  cardMeta: Map<number, CardMeta>,
  viewerSeatId?: number,
): { source?: { instanceId: number; name: string }; sourceAbilityId?: number } {
  const object = tables.objects.get(sourceId ?? 0)
  if (!object) {
    return {}
  }
  const ability = object.type === GameObjectType.Ability
  if (viewerSeatId != null) {
    const parent = ability && object.parentId ? tables.objects.get(object.parentId) : undefined
    if (
      !visiblePromptObject(object, tables, viewerSeatId) ||
      (parent && !visiblePromptObject(parent, tables, viewerSeatId))
    ) {
      return {}
    }
  }
  const name = ability
    ? abilitySourceName(object, tables, cardMeta)
    : objectLabel(object.instanceId, tables, cardMeta, '')
  const instanceId = (ability && object.parentId) || object.instanceId
  return name
    ? { source: { instanceId, name }, ...(ability && { sourceAbilityId: object.instanceId }) }
    : {}
}

export function objectZoneType(instanceId: number, tables: GreTables): number {
  for (const zone of tables.zones.values()) {
    if (zone.objectInstanceIds.includes(instanceId)) {
      return zone.type
    }
  }
  return 0
}

export function objectIsPhasedOut(instanceId: number, tables: GreTables): boolean {
  return (
    tables.objects.get(instanceId)?.zoneId === PHASED_OUT_ZONE_ID &&
    objectZoneType(instanceId, tables) === ZoneType.Battlefield
  )
}

export function applyGsmToTables(current: GreTables, gsm: GameStateMessage): GreTables {
  const objects = new Map(current.objects)
  const zones = new Map(current.zones)
  const players = new Map(current.players)

  const deletedIds = new Set((gsm.diffDeletedInstanceIds ?? []).filter((v) => v > 0))
  for (const id of deletedIds) {
    objects.delete(id)
  }

  for (const obj of gsm.gameObjects ?? []) {
    const instanceId = obj.instanceId ?? 0
    if (instanceId > 0) {
      objects.set(instanceId, { ...obj, instanceId })
    }
  }
  for (const annotation of gsm.annotations ?? []) {
    if (!annotationHasType(annotation, AnnotationType.RevealedCardDeleted)) {
      continue
    }
    for (const id of annotation.affectedIds ?? []) {
      if (id > 0) {
        objects.delete(id)
      }
    }
  }
  for (const zone of gsm.zones ?? []) {
    const zoneId = zone.zoneId ?? 0
    if (zoneId > 0) {
      zones.set(zoneId, {
        zoneId,
        type: zone.type ?? 0,
        ownerSeatId: zone.ownerSeatId ?? 0,
        objectInstanceIds: (zone.objectInstanceIds ?? []).filter((v) => v > 0),
      })
    }
  }
  // The server never re-emits a zone listing solely to drop a GC'd id — purge
  // deleted instances from every zone (freshly set above, or carried over from
  // `current`) so zone-authoritative reads don't see ghosts.
  if (deletedIds.size > 0) {
    for (const [zoneId, zone] of zones) {
      if (zone.objectInstanceIds.some((id) => deletedIds.has(id))) {
        zones.set(zoneId, {
          ...zone,
          objectInstanceIds: zone.objectInstanceIds.filter((id) => !deletedIds.has(id)),
        })
      }
    }
  }
  for (const player of gsm.players ?? []) {
    const seatId = player.systemSeatNumber ?? 0
    if (seatId > 0) {
      players.set(seatId, player)
    }
  }

  const stackZoneIds = new Set(
    Array.from(zones.values())
      .filter((zone) => zone.type === ZoneType.Stack)
      .map((zone) => zone.zoneId),
  )
  const listedInAnyZone = new Set(
    Array.from(zones.values()).flatMap((zone) => zone.objectInstanceIds),
  )
  const previouslyListed = new Set(
    Array.from(current.zones.values()).flatMap((zone) => zone.objectInstanceIds),
  )
  const isPendingStackAbility = (id: number) => {
    const object = objects.get(id)
    return (
      object?.type === GameObjectType.Ability &&
      stackZoneIds.has(object.zoneId ?? 0) &&
      !listedInAnyZone.has(id)
    )
  }
  const previousOrder =
    current.stackAbilityOrder ??
    Array.from(current.objects.keys()).filter((id) => !previouslyListed.has(id))
  const retained = previousOrder.filter(isPendingStackAbility)
  // The producer emits each ability batch top-first. New batches precede retained
  // abilities; object refreshes do not change their observed position.
  const introduced = Array.from(
    new Set((gsm.gameObjects ?? []).map((object) => object.instanceId ?? 0)),
  ).filter((id) => {
    const previous = current.objects.get(id)
    const object = objects.get(id)
    const enteredStack =
      !previous || previous.type !== GameObjectType.Ability || previous.zoneId !== object?.zoneId
    return enteredStack && isPendingStackAbility(id) && !retained.includes(id)
  })
  return {
    objects,
    zones,
    players,
    stackAbilityOrder: gsm.type === GameStateType.Full ? [] : [...introduced, ...retained],
  }
}
