/** What the "could not start" panel shows for a failed launch. */

import { playerFailureText } from '@engine/runtime/gre-session'
import { BrowserDeckRejected } from '@engine/worker/browser-engine'

export type LaunchError = { message: string; deckRejected: boolean }

export function launchFailure(error: unknown, fallback: string): LaunchError {
  return {
    message: error instanceof Error ? playerFailureText(error.message) : fallback,
    deckRejected: error instanceof BrowserDeckRejected,
  }
}
