import type { CardView, LegalAction } from '@engine/state/gre-view-types'

/**
 * The permanents to light while a player points at a card in hand: the engine's proposed
 * automatic payment for the card's one offered play. Several offers (an alternative cost, a
 * second mode of casting) each pay differently, so none is previewed; neither is a card the
 * engine offers no payment for.
 */
export function payPreviewOf(actions: readonly LegalAction[]): number[] {
  const paid = actions.filter((action) => action.payWith && action.payWith.length > 0)
  return paid.length === 1 && actions.length === 1 ? paid[0]!.payWith! : []
}

/**
 * The previewed payment on the board. A pressed or dragged hand card (from pointerdown, the only
 * way to point without a mouse) previews the exact play a drop submits; otherwise the hovered hand
 * card previews its one offered play.
 */
export function boardPayPreview(
  hand: readonly CardView[],
  actions: readonly LegalAction[],
  hovered: CardView | null,
  dragged: LegalAction | null,
): Set<number> {
  if (dragged) {
    return new Set(payPreviewOf([dragged]))
  }
  if (!hovered || !hand.some((card) => card.instanceId === hovered.instanceId)) {
    return new Set()
  }
  return new Set(payPreviewOf(actions.filter((action) => action.instanceId === hovered.instanceId)))
}
