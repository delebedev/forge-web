import {
  AnnotationType,
  GameObjectType,
  Visibility,
  ZoneType,
  type AnnotationInfo,
} from '../generated/gre'
import { annotationDetail, annotationDetailInt, annotationHasType } from './gre-records'
import { objectZoneType, type GreTables } from './gre-tables'

/** Only the published layer, not the overlay by itself, can change a visible permanent's presentation. */
export function visibleCopyDefinitions(
  tables: GreTables,
  rows: Iterable<AnnotationInfo>,
  viewerSeatId: number,
): ReadonlyMap<number, number> | undefined {
  let definitions: Map<number, number> | undefined
  for (const row of rows) {
    if (
      !annotationHasType(row, AnnotationType.CopiedObject) ||
      !annotationHasType(row, AnnotationType.LayeredEffect) ||
      annotationDetail(row, 'LayeredEffectType')?.valueString?.[0] !== 'CopyObject' ||
      annotationDetailInt(row, 'effect_id') <= 0 ||
      row.redactAffected ||
      row.excludedSeatIds?.includes(viewerSeatId) ||
      row.temporarilyExcludedSeatIds?.includes(viewerSeatId) ||
      row.affectedIds?.length !== 1
    ) {
      continue
    }
    const instanceId = row.affectedIds[0]!
    const object = tables.objects.get(instanceId)
    const copied = annotationDetailInt(row, 'copyFromGrpid')
    if (
      copied > 0 &&
      object?.overlayGrpId === copied &&
      object.type === GameObjectType.Card &&
      object.visibility === Visibility.Public &&
      !object.isFacedown &&
      objectZoneType(instanceId, tables) === ZoneType.Battlefield
    ) {
      definitions ??= new Map()
      definitions.set(instanceId, copied)
    }
  }
  return definitions
}
