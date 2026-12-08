/**
 * Reads for journey assertions over messages captured from a live page. The
 * capture arrives as untyped JSON, so these coerce instead of trusting a shape;
 * engine code reads the generated GRE types and has no use for them.
 */
export function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

export function asNumber(value: unknown): number {
  return typeof value === 'number' ? value : 0
}
