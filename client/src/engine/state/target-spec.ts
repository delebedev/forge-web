/**
 * TargetSpec is the persistent record of targets confirmed for a stack object.
 * It is intentionally projected into arrows here rather than exposed as raw
 * GRE annotation data to board components.
 */
import type { BoardArrow } from './arrow-view'
import { annotationDetailInt, annotationHasType } from './gre-records'
import type { GreTables } from './gre-tables'
import { AnnotationType, ZoneType, type AnnotationInfo } from '../generated/gre'

type TargetSpec = {
  annotationId: number
  affectorId: number
  affectedIds: number[]
}

export function isLiveTargetSpec(annotation: AnnotationInfo, tables: GreTables): boolean {
  const spec = targetSpec(annotation)
  return spec != null && stackInstanceIds(tables).has(spec.affectorId)
}

/** Derive one relationship edge per selected target, preserving group order. */
export function targetSpecArrows(
  annotations: Iterable<AnnotationInfo>,
  tables: GreTables,
  viewerSeatId: number,
  opponentSeatId: number,
): BoardArrow[] {
  const stackIds = stackInstanceIds(tables)
  const arrows: BoardArrow[] = []

  for (const annotation of annotations) {
    const spec = targetSpec(annotation)
    if (!spec || !stackIds.has(spec.affectorId)) {
      continue
    }

    for (const [targetIndex, targetId] of spec.affectedIds.entries()) {
      arrows.push({
        id: `target-spec-${spec.annotationId}-${targetIndex}`,
        kind: 'targetSpec',
        from: String(spec.affectorId),
        to: targetKey(targetId, tables, viewerSeatId, opponentSeatId),
      })
    }
  }

  return arrows
}

/** The ability ID on each confirmed target group, keyed to its owning stack instance. */
export function targetSpecAbilityIds(
  annotations: Iterable<AnnotationInfo>,
): Map<number, Set<number>> {
  const groups = new Map<number, Set<number>>()
  for (const annotation of annotations) {
    const spec = targetSpec(annotation)
    if (!spec) {
      continue
    }
    const grpId = annotationDetailInt(annotation, 'abilityGrpId')
    if (grpId <= 0) {
      continue
    }
    const ids = groups.get(spec.affectorId) ?? new Set<number>()
    ids.add(grpId)
    groups.set(spec.affectorId, ids)
  }
  return groups
}

function targetSpec(annotation: AnnotationInfo): TargetSpec | null {
  if (!annotationHasType(annotation, AnnotationType.TargetSpec)) {
    return null
  }
  const annotationId = annotation.id ?? 0
  const affectorId = annotation.affectorId ?? 0
  const affectedIds = (annotation.affectedIds ?? []).filter((id) => id > 0)
  if (annotationId <= 0 || affectorId <= 0 || affectedIds.length === 0) {
    return null
  }
  return { annotationId, affectorId, affectedIds }
}

function stackInstanceIds(tables: GreTables): Set<number> {
  return new Set(
    Array.from(tables.zones.values())
      .filter((zone) => zone.type === ZoneType.Stack)
      .flatMap((zone) => zone.objectInstanceIds),
  )
}

function targetKey(
  targetId: number,
  tables: GreTables,
  viewerSeatId: number,
  opponentSeatId: number,
): string {
  if (tables.players.size > 2 || !tables.players.has(targetId)) {
    return String(targetId)
  }
  if (targetId === viewerSeatId) {
    return 'self'
  }
  if (targetId === opponentSeatId) {
    return 'opponent'
  }
  return String(targetId)
}
