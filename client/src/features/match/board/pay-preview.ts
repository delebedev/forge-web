import type { LegalAction } from '@engine/state/gre-view-types'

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
