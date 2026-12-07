import { enumName } from '@engine/wire/gre-proto'
import { OrderingContext } from '../generated/gre'
import { subZoneTypeLabel, zoneTypeLabel } from './gre-labels'
import { asArray, asNumber, isRecord } from './gre-records'
import type { ProtoObject } from './gre-records'
import { objectGrpId, objectLabel, objectZoneType } from './gre-tables'
import type { GreTables } from './gre-tables'
import type {
  AttackCandidate,
  BlockCandidate,
  CardMeta,
  DamageAssignerCandidate,
  DamageAssignmentCandidate,
  GroupCandidate,
  GroupSpecCandidate,
  OrderCandidate,
  SearchCandidate,
  SelectNCandidate,
} from './gre-view-types'

export function attackCandidateView(
  attacker: ProtoObject,
  optionIndex: number,
  damageRecipient: ProtoObject,
  viewerSeatId: number,
  selectedKeys: Set<string>,
  tables: GreTables,
  cardMeta: Map<number, CardMeta>,
): AttackCandidate | null {
  const attackerInstanceId = asNumber(attacker['attackerInstanceId'])
  if (attackerInstanceId <= 0) {
    return null
  }
  const grpId = objectGrpId(attackerInstanceId, tables)
  return {
    attackerInstanceId,
    optionIndex,
    damageRecipient,
    damageRecipientKey: damageRecipientIdentity(damageRecipient),
    damageRecipientName: damageRecipientLabel(damageRecipient, viewerSeatId, tables, cardMeta),
    grpId,
    name: objectLabel(attackerInstanceId, tables, cardMeta, 'Creature'),
    selected: selectedKeys.has(attackOptionKey(attackerInstanceId, optionIndex, damageRecipient)),
  }
}

export function attackOptionKey(
  attackerInstanceId: number,
  optionIndex: number,
  damageRecipient: ProtoObject,
): string {
  return `${attackerInstanceId}:${optionIndex}:${damageRecipientIdentity(damageRecipient)}`
}

export function damageRecipientIdentity(recipient: ProtoObject): string {
  return [
    asNumber(recipient['type']),
    asNumber(recipient['teamId']),
    asNumber(recipient['playerSystemSeatId']),
    asNumber(recipient['planeswalkerInstanceId']),
  ].join(':')
}

function damageRecipientLabel(
  recipient: ProtoObject,
  viewerSeatId: number,
  tables: GreTables,
  cardMeta: Map<number, CardMeta>,
): string {
  const seatId = asNumber(recipient['playerSystemSeatId'])
  if (seatId > 0) {
    return playerLabel(seatId, viewerSeatId)
  }
  const instanceId = asNumber(recipient['planeswalkerInstanceId'])
  return instanceId > 0 ? objectLabel(instanceId, tables, cardMeta, 'Planeswalker') : 'Defender'
}

function playerLabel(seatId: number, viewerSeatId: number): string {
  return seatId === viewerSeatId ? 'You' : 'Opponent'
}

export function blockCandidateView(
  blocker: ProtoObject,
  selectedAssignments: Map<number, number>,
  tables: GreTables,
  cardMeta: Map<number, CardMeta>,
): BlockCandidate | null {
  const blockerInstanceId = asNumber(blocker['blockerInstanceId'])
  if (blockerInstanceId <= 0) {
    return null
  }
  const blockerGrpId = objectGrpId(blockerInstanceId, tables)
  const selectedAttackerIds = new Set(
    asArray(blocker['selectedAttackerInstanceIds'])
      .map(asNumber)
      .filter((id) => id > 0),
  )
  const assigned = selectedAssignments.get(blockerInstanceId)
  if (assigned != null) {
    selectedAttackerIds.add(assigned)
  }
  const attackerIds = new Set(
    [...asArray(blocker['attackerInstanceIds']).map(asNumber), ...selectedAttackerIds].filter(
      (id) => id > 0,
    ),
  )
  return {
    blockerInstanceId,
    blockerGrpId,
    blockerName: objectLabel(blockerInstanceId, tables, cardMeta, 'Creature'),
    attackers: Array.from(attackerIds).map((attackerInstanceId) => {
      const grpId = objectGrpId(attackerInstanceId, tables)
      return {
        attackerInstanceId,
        grpId,
        name: objectLabel(attackerInstanceId, tables, cardMeta, 'Creature'),
        selected: selectedAttackerIds.has(attackerInstanceId),
      }
    }),
  }
}

export function damageAssignerCandidateView(
  assigner: ProtoObject,
  selectedDamage: Map<string, number>,
  tables: GreTables,
  cardMeta: Map<number, CardMeta>,
  viewerSeatId: number,
  interactionKey: number,
): DamageAssignerCandidate | null {
  const instanceId = asNumber(assigner['instanceId'])
  if (instanceId <= 0) {
    return null
  }
  const grpId = objectGrpId(instanceId, tables)
  const assignments = asArray(assigner['assignments'])
    .map((assignment) =>
      damageAssignmentCandidateView(
        instanceId,
        assignment,
        selectedDamage,
        tables,
        cardMeta,
        viewerSeatId,
        interactionKey,
      ),
    )
    .filter((value): value is DamageAssignmentCandidate => value != null)
  const assignedTotal = assignments.reduce((sum, assignment) => sum + assignment.assignedDamage, 0)
  return {
    interactionKey,
    instanceId,
    grpId,
    name: objectLabel(instanceId, tables, cardMeta, 'Attacker'),
    totalDamage: asNumber(assigner['totalDamage']),
    assignedTotal,
    canIgnoreBlockers: assigner['canIgnoreBlockers'] === true,
    assignments,
  }
}

function damageAssignmentCandidateView(
  assignerId: number,
  value: unknown,
  selectedDamage: Map<string, number>,
  tables: GreTables,
  cardMeta: Map<number, CardMeta>,
  viewerSeatId: number,
  interactionKey: number,
): DamageAssignmentCandidate | null {
  if (!isRecord(value)) {
    return null
  }
  const instanceId = asNumber(value['instanceId'])
  if (instanceId <= 0) {
    return null
  }
  const object = tables.objects.get(instanceId)
  const grpId = objectGrpId(instanceId, tables)
  const key = damageAssignmentKey(assignerId, instanceId)
  const isDefender = object == null
  return {
    interactionKey,
    instanceId,
    grpId,
    name: objectLabel(
      instanceId,
      tables,
      cardMeta,
      isDefender ? playerLabel(instanceId, viewerSeatId) : 'Creature',
    ),
    minDamage: asNumber(value['minDamage']),
    maxDamage: asNumber(value['maxDamage']),
    assignedDamage: selectedDamage.get(key) ?? asNumber(value['assignedDamage']),
    isDefender,
  }
}

export function damageAssignmentKey(assignerId: number, assignmentId: number): string {
  return `${assignerId}:${assignmentId}`
}

export function groupCandidateView(
  instanceId: number,
  selectedGroups: Map<number, number>,
  tables: GreTables,
  cardMeta: Map<number, CardMeta>,
): GroupCandidate | null {
  if (instanceId <= 0) {
    return null
  }
  const grpId = objectGrpId(instanceId, tables)
  return {
    instanceId,
    grpId,
    name: objectLabel(instanceId, tables, cardMeta, 'Card'),
    selectedGroup: selectedGroups.get(instanceId) ?? 0,
  }
}

export function orderCandidateView(
  instanceId: number,
  order: number[],
  tables: GreTables,
  cardMeta: Map<number, CardMeta>,
): OrderCandidate | null {
  if (instanceId <= 0) {
    return null
  }
  const grpId = objectGrpId(instanceId, tables)
  const idx = order.indexOf(instanceId)
  return {
    instanceId,
    grpId,
    name: objectLabel(instanceId, tables, cardMeta, 'Card'),
    position: idx >= 0 ? idx + 1 : null,
  }
}

export function orderContextLabel(context: number): string {
  switch (context) {
    case OrderingContext.OrderingForBottom:
      return 'Order on bottom (first picked goes first)'
    case OrderingContext.OrderingForTop:
      return 'Order on top (first picked goes first)'
    default:
      return 'Choose an order'
  }
}

export function groupSpecView(spec: ProtoObject, index: number, count: number): GroupSpecCandidate {
  const zoneType = asNumber(spec['zoneType'])
  const subZoneType = asNumber(spec['subZoneType'])
  return {
    index,
    label: groupSpecLabel(zoneType, subZoneType),
    zoneType,
    subZoneType,
    lowerBound: asNumber(spec['lowerBound']),
    upperBound: asNumber(spec['upperBound']),
    count,
  }
}

function groupSpecLabel(zoneType: number, subZoneType: number): string {
  const zone = zoneTypeLabel(zoneType)
  const subZone = subZoneTypeLabel(subZoneType)
  return `${zone}${subZone ? ` / ${subZone}` : ''}`
}

export function dungeonRoomName(
  abilityGrpId: number,
  cardMeta: ReadonlyMap<number, CardMeta>,
): string | null {
  for (const card of cardMeta.values()) {
    const text = card.abilities?.[abilityGrpId]?.text
    if (text?.includes(' — ')) {
      return text.split(' — ')[0] ?? null
    }
  }
  return null
}

export function selectNCandidateView(
  instanceId: number,
  selectedIds: Set<number>,
  tables: GreTables,
  cardMeta: Map<number, CardMeta>,
  listType = 0,
  staticList = 0,
  interactionKey = 0,
  idType = 0,
): SelectNCandidate | null {
  if (listType === 2 && (idType === 4 || idType === 5)) {
    const name =
      idType === 4
        ? (cardMeta.get(instanceId)?.name ?? `Card ${instanceId}`)
        : (dungeonRoomName(instanceId, cardMeta) ?? `Ability ${instanceId}`)
    return {
      interactionKey,
      instanceId,
      grpId: idType === 4 ? instanceId : 0,
      name,
      zoneType: 0,
      selected: selectedIds.has(instanceId),
      staticChoice: true,
    }
  }
  const isStaticChoice = listType === 1 || listType === 3
  if (instanceId < 0 || (instanceId === 0 && !isStaticChoice)) {
    return null
  }
  // A static subset of a named list carries list values, which may equal a live object's id.
  const listValue = listType === 3 && staticList !== 0
  const object = listValue ? undefined : tables.objects.get(instanceId)
  if (!object && isStaticChoice) {
    return {
      interactionKey,
      instanceId,
      grpId: staticList === 13 ? instanceId : 0,
      name: staticChoiceLabel(instanceId, staticList, cardMeta),
      zoneType: 0,
      selected: selectedIds.has(instanceId),
      staticChoice: true,
    }
  }
  const grpId = objectGrpId(instanceId, tables)
  return {
    interactionKey,
    instanceId,
    grpId,
    name: objectLabel(instanceId, tables, cardMeta, 'Card'),
    zoneType: objectZoneType(instanceId, tables),
    selected: selectedIds.has(instanceId),
    staticChoice: false,
  }
}

function staticChoiceLabel(
  id: number,
  staticList: number,
  cardMeta: Map<number, CardMeta>,
): string {
  if (staticList === 1 || staticList === 6) {
    return ['Colorless', 'White', 'Blue', 'Black', 'Red', 'Green'][id] ?? 'Option'
  }
  if (staticList === 14) {
    return id === 0 ? 'Even' : id === 1 ? 'Odd' : 'Option'
  }
  if (staticList === 4) {
    return displayEnumName(enumName('CardType', id))
  }
  if (staticList === 5) {
    return displayEnumName(enumName('SubType', id))
  }
  if (staticList === 13) {
    return cardMeta.get(id)?.name ?? 'Card'
  }
  return 'Option'
}

export function displayEnumName(name: string | null): string {
  return (
    name
      ?.replace(/_[0-9a-f]{4}$/i, '')
      .replaceAll('_', ' ')
      .replace(/([a-z])([A-Z])/g, '$1 $2') ?? 'Option'
  )
}

export function searchCandidateView(
  instanceId: number,
  selectedIds: Set<number>,
  soughtIds: Set<number>,
  tables: GreTables,
  cardMeta: Map<number, CardMeta>,
): SearchCandidate | null {
  if (instanceId <= 0) {
    return null
  }
  const grpId = objectGrpId(instanceId, tables)
  return {
    instanceId,
    grpId,
    name: objectLabel(instanceId, tables, cardMeta, 'Card'),
    zoneType: objectZoneType(instanceId, tables),
    selected: selectedIds.has(instanceId),
    sought: soughtIds.has(instanceId),
  }
}
