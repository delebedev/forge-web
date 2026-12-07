import { AnnotationType, GameObjectType, GameStateType, ZoneType } from '../generated/gre'
import { PHASED_OUT_ZONE_ID } from './gre-constants'
import { annotationHasType, asArray, asNumber, isRecord, protoFieldArray } from './gre-records'
import type { ProtoObject } from './gre-records'
import type { CardMeta, ObjectId } from './gre-view-types'

export type Zone = {
  zoneId: number
  type: number
  ownerSeatId: number
  objectInstanceIds: number[]
}

export type GameObject = {
  instanceId: number
  /**
   * What kind of object this is — a card, a token, an ability on the stack, and
   * so on. Present on every object the server sends; optional here only because
   * synthetic fixtures predate it. See GAME_OBJECT_TYPE_* below.
   */
  type?: number
  grpId?: number
  parentId?: number
  objectSourceGrpId?: number
  uniqueAbilities?: Array<{ id: number; grpId: number }>
  zoneId?: number
  ownerSeatId?: number
  controllerSeatId?: number
  isTapped?: boolean
  isFacedown?: boolean
  isCopy?: boolean
  cardTypes?: number[]
  superTypes?: number[]
  subtypes?: number[]
  power?: { value?: number }
  toughness?: { value?: number }
  attackState?: number
  blockState?: number
  blockInfo?: { attackerIds?: number[] }
  visibility?: number
  viewers?: number[]
}

export type Player = {
  lifeTotal?: number
  systemSeatNumber?: number
  startingLifeTotal?: number
  teamId?: number
}

export type Action = {
  actionType?: number
  instanceId?: number
  grpId?: number
  facetId?: number
  abilityGrpId?: number
  uniqueAbilityId?: number
  sourceId?: number
  alternativeGrpId?: number
  alternativeSourceZcid?: number
  shouldStop?: boolean
  manaCost?: unknown[]
  manaPaymentOptions?: unknown[]
  manaSelections?: unknown[]
}

export type GreTables = {
  objects: Map<ObjectId, GameObject>
  zones: Map<number, Zone>
  players: Map<number, Player>
  /** Pending unlisted stack abilities in observed top-first batch order. */
  stackAbilityOrder?: number[]
}

export function objectGrpId(instanceId: number, tables: GreTables): number {
  return tables.objects.get(instanceId)?.grpId ?? 0
}

export function objectLabel(
  instanceId: number,
  tables: GreTables,
  cardMeta: Map<number, CardMeta>,
  fallback?: string,
): string {
  const object = tables.objects.get(instanceId)
  if (object?.type === GameObjectType.Emblem) {
    const name = cardMeta.get(object.objectSourceGrpId ?? 0)?.name
    return name ? `${name} emblem` : 'Emblem'
  }
  return (
    cardMeta.get(object?.grpId ?? 0)?.name ?? fallback ?? (object?.type === 3 ? 'Ability' : 'Card')
  )
}

/**
 * The grpId naming an ability's source: an emblem parent's creator (the emblem's own grpId has
 * no card metadata), otherwise the parent's grpId, or the ability's own `objectSourceGrpId`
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
  return source.type === GameObjectType.Emblem ? source.objectSourceGrpId : source.grpId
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

export function applyGsmToTables(current: GreTables, gsm: ProtoObject): GreTables {
  const objects = new Map(current.objects)
  const zones = new Map(current.zones)
  const players = new Map(current.players)

  const deletedIds = new Set(
    asArray(gsm['diffDeletedInstanceIds'])
      .map(asNumber)
      .filter((v) => v > 0),
  )
  for (const id of deletedIds) {
    objects.delete(id)
  }

  for (const obj of asArray(gsm['gameObjects'])) {
    if (!isRecord(obj)) {
      continue
    }
    const instanceId = asNumber(obj['instanceId'])
    if (instanceId > 0) {
      objects.set(instanceId, obj as GameObject)
    }
  }
  for (const annotation of asArray(gsm['annotations'])) {
    if (
      !isRecord(annotation) ||
      !annotationHasType(annotation, AnnotationType.RevealedCardDeleted, 'RevealedCardDeleted')
    ) {
      continue
    }
    for (const id of protoFieldArray(annotation['affectedIds'])) {
      const n = asNumber(id)
      if (n > 0) {
        objects.delete(n)
      }
    }
  }
  for (const zone of asArray(gsm['zones'])) {
    if (!isRecord(zone)) {
      continue
    }
    const zoneId = asNumber(zone['zoneId'])
    if (zoneId > 0) {
      zones.set(zoneId, {
        zoneId,
        type: asNumber(zone['type']),
        ownerSeatId: asNumber(zone['ownerSeatId']),
        objectInstanceIds: asArray(zone['objectInstanceIds'])
          .map(asNumber)
          .filter((v) => v > 0),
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
  for (const player of asArray(gsm['players'])) {
    if (!isRecord(player)) {
      continue
    }
    const seatId = asNumber(player['systemSeatNumber'])
    if (seatId > 0) {
      players.set(seatId, player as Player)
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
    new Set(
      asArray(gsm['gameObjects'])
        .filter(isRecord)
        .map((object) => asNumber(object['instanceId'])),
    ),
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
    stackAbilityOrder:
      asNumber(gsm['type']) === GameStateType.Full ? [] : [...introduced, ...retained],
  }
}
