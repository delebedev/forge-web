import type { AnnotationInfo, AnnotationType, KeyValuePairInfo } from '../generated/gre'

/** Untrusted JSON (worker events, journals, catalogue data), not a decoded GRE message. */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Whether a decoded annotation carries `type`; the decoder yields numeric enum values. */
export function annotationHasType(annotation: AnnotationInfo, type: AnnotationType): boolean {
  return annotation.type?.includes(type) ?? false
}

export function annotationVisibleToViewer(
  annotation: AnnotationInfo,
  viewerSeatId: number,
): boolean {
  return (
    !annotation.excludedSeatIds?.includes(viewerSeatId) &&
    !annotation.temporarilyExcludedSeatIds?.includes(viewerSeatId)
  )
}

/** First int32 (or uint32) detail value stored under `key`, or 0 when absent. */
export function annotationDetailInt(annotation: AnnotationInfo, key: string): number {
  const detail = annotation.details?.find((value) => value.key === key)
  return detail?.valueInt32?.[0] || detail?.valueUint32?.[0] || 0
}

/** The detail row stored under `key`, if the annotation carries one. */
export function annotationDetail(
  annotation: AnnotationInfo,
  key: string,
): KeyValuePairInfo | undefined {
  return annotation.details?.find((value) => value.key === key)
}

/** Every int32 and uint32 value of every detail row stored under `key`. */
export function annotationDetailInts(annotation: AnnotationInfo, key: string): number[] {
  return (annotation.details ?? [])
    .filter((detail) => detail.key === key)
    .flatMap((detail) => [...(detail.valueInt32 ?? []), ...(detail.valueUint32 ?? [])])
}
