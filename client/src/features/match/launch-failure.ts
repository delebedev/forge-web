/** What the "could not start" panel shows for a failed launch. */

import { PositionRejected } from '@engine/runtime/browser-launch'
import { playerFailureText } from '@engine/runtime/gre-session'
import { BrowserDeckRejected, BrowserEngineFailure } from '@engine/worker/browser-engine'
import { downloadFailureText } from '@engine/worker/browser-runtime'

/** `pageOutdated`: the live engine refused this page as older; only a reload helps. */
export type LaunchError = {
  message: string
  deckRejected: boolean
  positionRejected: boolean
  pageOutdated: boolean
  downloadFailed?: true
}

export function launchFailureTitle(error: LaunchError): string {
  return error.deckRejected
    ? "This deck can't be played"
    : error.pageOutdated
      ? 'Forge Web was updated'
      : error.downloadFailed
        ? 'Game didn’t start'
        : 'Browser game could not start'
}

export function launchFailure(error: unknown, fallback: string): LaunchError {
  const download = error instanceof BrowserEngineFailure && downloadFailureText(error.diagnostic)
  return {
    message: download || (error instanceof Error ? playerFailureText(error.message) : fallback),
    ...(download && { downloadFailed: true }),
    positionRejected: error instanceof PositionRejected,
    deckRejected: error instanceof BrowserDeckRejected,
    pageOutdated: error instanceof BrowserEngineFailure && error.diagnostic.kind === 'stale-page',
  }
}
