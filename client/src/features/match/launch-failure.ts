/** What the "could not start" panel shows for a failed launch. */

import { PositionRejected } from '@engine/runtime/browser-launch'
import { playerFailureText } from '@engine/runtime/gre-session'
import { BrowserDeckRejected, BrowserEngineFailure } from '@engine/worker/browser-engine'

/** `pageOutdated`: the live engine refused this page as older; only a reload helps. */
export type LaunchError = {
  message: string
  deckRejected: boolean
  positionRejected: boolean
  pageOutdated: boolean
}

export function launchFailure(error: unknown, fallback: string): LaunchError {
  return {
    message: error instanceof Error ? playerFailureText(error.message) : fallback,
    positionRejected: error instanceof PositionRejected,
    deckRejected: error instanceof BrowserDeckRejected,
    pageOutdated: error instanceof BrowserEngineFailure && error.diagnostic.kind === 'stale-page',
  }
}
