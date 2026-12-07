export type ProtoObject = Record<string, unknown>

export function isRecord(value: unknown): value is ProtoObject {
  return typeof value === 'object' && value != null && !Array.isArray(value)
}

export function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

export function protoFieldArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : value == null ? [] : [value]
}

/**
 * Annotation type test, tolerant of both wire encodings. `gre-proto.ts` decodes
 * with `enums: Number`, so `type` is normally numeric — but fixtures and hand-
 * written test data carry the enum name, and `asNumber` yields 0 for a string,
 * so the numeric arm alone would silently never match those. Both arms are
 * required; a single shared predicate keeps that subtlety in one place.
 */
export function annotationHasType(annotation: ProtoObject, type: number, name: string): boolean {
  return protoFieldArray(annotation['type']).some(
    (value) => asNumber(value) === type || value === name,
  )
}

export function asNumber(value: unknown): number {
  return typeof value === 'number' ? value : 0
}

export function annotationDetailInt(annotation: ProtoObject, key: string): number {
  const detail = asArray(annotation['details']).find(
    (value) => isRecord(value) && value['key'] === key,
  )
  if (!isRecord(detail)) {
    return 0
  }
  return asNumber(asArray(detail['valueInt32'])[0]) || asNumber(asArray(detail['valueUint32'])[0])
}
