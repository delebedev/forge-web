import type { CastOptionEffect } from '@engine/state/gre-view-types'

export function castEffectLabel(
  effect: CastOptionEffect | undefined,
  sourceId: number | undefined,
): string | undefined {
  if (!effect || effect.sourceId !== sourceId) {
    return
  }
  return `${effect.damage} damage${effect.scry > 0 ? ` · Scry ${effect.scry}` : ''}`
}
