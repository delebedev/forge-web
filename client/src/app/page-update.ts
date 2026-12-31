/**
 * Takes a new release at a move to another page. The reload lands on the page the player chose,
 * with its history entry in place, and loses nothing a move would have kept: when in doubt, the
 * move stays in the page and a later one, or the next game start, takes the release.
 */

import { tableInvite } from '@shared/table-invite'
import { greSession } from '@engine/runtime/gre-session'
import { retiredReplayDeliveries } from '@engine/replay/retired-replay-deliveries'
import { decksStore } from '@features/decks/decks-store'
import { draftStore } from '@features/limited/draft-store'
import { sealedStore } from '@features/limited/sealed-store'
import { holdsRefusedWrites } from '@shared/browser-storage'
import { feedbackForm } from '@shared/feedback'
import { isPrivateTablePath } from '@shared/observability/private-path'
import { featureGates } from '@shared/release/feature-gates'
import { liveRelease } from '@shared/release/live-release'
import type { PageUpdate, RouterState } from '@shared/router'
import { PUBLIC_SCREENS } from './routes'

/** What the player made or chose and only this page has. No automatic reload may drop it. */
export function holdsUnsaved(): boolean {
  return (
    !!tableInvite || decksStore.pending || holdsRefusedWrites() || feedbackForm.snapshot() !== null
  )
}

/** What this page still does or shows for the player beyond the page it leaves. */
function busy(): boolean {
  const { searchQuery, colorFilter } = decksStore.snapshot()
  return (
    !!tableInvite ||
    greSession.snapshot().browserPhase !== 'idle' ||
    draftStore.phase !== 'idle' ||
    sealedStore.phase !== 'idle' ||
    // The record of a finished game is still being sent.
    retiredReplayDeliveries.diagnostics().matches > 0 ||
    searchQuery !== '' ||
    colorFilter.size > 0
  )
}

function changesPage(from: RouterState, to: RouterState): boolean {
  return (
    from.route !== to.route &&
    !(PUBLIC_SCREENS.includes(from.route) && PUBLIC_SCREENS.includes(to.route)) &&
    // A game starts or is put away around these moves. A start takes the release by itself.
    from.route !== 'match' &&
    to.route !== 'match' &&
    from.route !== 'browser-challenge' &&
    // Opening an invite already loads a fresh document. A seated player can return in this one.
    !isPrivateTablePath(to.path)
  )
}

export const updateOnMove: PageUpdate = (from, to) => {
  if (from.route !== to.route) {
    featureGates.applyStops()
  }
  if (liveRelease.reloading) {
    // The page is on its way: load the address of this move, not of the one before. A game start has
    // saved its setup for the new page; should the reload be stopped, the router opens it here.
    return liveRelease.reloadOnMove()
  }
  return changesPage(from, to) && !busy() && navigator.onLine && liveRelease.reloadOnMove()
}
