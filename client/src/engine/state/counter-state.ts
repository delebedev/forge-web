import { enumName } from '@engine/wire/gre-proto'
import { AnnotationType, type AnnotationInfo, type ForgeCounterInfo } from '../generated/gre'
import { annotationDetail, annotationHasType } from './gre-records'
import type { CardCounter } from './gre-view-types'

export function counterTotals(annotations: Iterable<AnnotationInfo>): Map<number, CardCounter[]> {
  const counters = new Map<number, Map<number, CardCounter>>()
  for (const annotation of annotations) {
    if (!annotationHasType(annotation, AnnotationType.Counter)) {
      continue
    }
    const type = annotationDetail(annotation, 'counter_type')?.valueInt32?.[0] ?? 0
    const count = annotationDetail(annotation, 'count')?.valueInt32?.[0] ?? 0
    if (type <= 0) {
      continue
    }
    for (const id of (annotation.affectedIds ?? []).filter((id) => id > 0)) {
      const rows = counters.get(id) ?? new Map<number, CardCounter>()
      if (count > 0) {
        rows.set(type, { type, name: counterName(type), count })
      } else {
        rows.delete(type)
      }
      counters.set(id, rows)
    }
  }
  return new Map(
    [...counters].map(([id, rows]) => [
      id,
      [...rows].sort(([a], [b]) => a - b).map(([, counter]) => counter),
    ]),
  )
}

export function forgeCounterTotals(rows?: readonly ForgeCounterInfo[]): CardCounter[] {
  return (rows ?? []).flatMap(({ key, name, count }) =>
    key && name && count != null && count > 0 ? [{ type: key, name, count }] : [],
  )
}

function counterName(type: number): string {
  const name = enumName('CounterType', type)?.replace(/_[a-f0-9]+$/, '')
  if (!name) {
    return `Counter ${type}`
  }
  if (/^[PM]\d[PM]\d$/.test(name)) {
    return name
      .replace(/P/g, '+')
      .replace(/M/g, '-')
      .replace(/^([+-]\d)/, '$1/')
  }
  return name.replace(/([a-z])([A-Z])/g, '$1 $2')
}
