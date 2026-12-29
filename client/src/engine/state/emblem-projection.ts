import { artworkFrom } from '@shared/cards/card-artwork'
import type { GameObject } from './gre-tables'
import type { CardMeta, CardView } from './gre-view-types'

const RING_SOURCE = 87496
export const MONARCH_SOURCE = 108720

/** Emblem identity belongs to the object; display metadata belongs to its creator. */
export function emblemCardView(object: GameObject, cardMeta: Map<number, CardMeta>): CardView {
  const source = cardMeta.get(object.objectSourceGrpId ?? 0)
  const ring = object.objectSourceGrpId === RING_SOURCE
  const ringAbilities = ring
    ? new Set(object.uniqueAbilities?.map((ability) => ability.grpId).filter(Boolean)).size
    : undefined
  const fallback = ring
    ? 'The Ring'
    : object.objectSourceGrpId === MONARCH_SOURCE
      ? 'The Monarch'
      : 'Emblem'
  return effectView(object, source, 'Emblem', fallback, ringAbilities)
}

export function effectView(
  object: GameObject,
  source: CardMeta | undefined,
  typeLine: string,
  fallback: string,
  ringAbilities?: number,
): CardView {
  const rulesText =
    object.uniqueAbilities
      ?.map((ability) => source?.abilities?.[ability.grpId ?? 0]?.text)
      .filter(Boolean)
      .join('\n') ?? ''
  return {
    instanceId: object.instanceId,
    grpId: object.grpId ?? 0,
    objectType: object.type,
    name: source?.name ?? fallback,
    ringAbilities,
    typeLine,
    manaCost: '',
    powerToughness: '',
    rulesText,
    artwork: artworkFrom(source),
    tapped: false,
    attacking: false,
    playableLand: false,
    playableSpell: false,
    playableActivation: false,
    controllerSeatId: object.controllerSeatId ?? object.ownerSeatId ?? 0,
  }
}
