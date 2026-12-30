import { subscribeRoute } from '@shared/router'
import { greSession } from './gre-session'
import { untilAborted } from './saved-match-idb'
import type { SavedMatch } from './saved-match'
import type { SavedResumeOffer } from './saved-resume-status'
import type { GreStartConfig } from './start'

// Allow time for the other-tab ping and release probe, even when storage never replies.
const SAVE_CHECK_MS = 5_000
let reading: Promise<SavedResumeOffer | null> | undefined

export function checkSavedGame(): Promise<SavedResumeOffer | null> {
  return (reading ??= untilAborted(greSession.resumeOffer(), AbortSignal.timeout(SAVE_CHECK_MS))
    .catch(() => null)
    .finally(() => {
      reading = undefined
    }))
}

type StartRequest = {
  decision: ReturnType<typeof Promise.withResolvers<boolean>>
  retirement?: Promise<void>
}

let pending: StartRequest | undefined
let offer: Extract<SavedResumeOffer, { saved: SavedMatch }> | undefined
const listeners = new Set<() => void>()

export const pendingStartOffer = {
  snapshot: () => offer,
  subscribe(listener: () => void) {
    listeners.add(listener)
    return () => listeners.delete(listener)
  },
  recheck() {
    if (offer) {
      pending?.decision.resolve(true)
      publishOffer(undefined)
    }
  },
}

function publishOffer(next: typeof offer): void {
  offer = next
  listeners.forEach((listener) => listener())
}

export function cancelBrowserStart(): void {
  pending?.decision.resolve(false)
  pending = undefined
  if (offer) {
    publishOffer(undefined)
  }
}

export function letSavedGameGo(saved: SavedMatch): void {
  const retirement = greSession.declineSaved(saved)
  if (pending) {
    pending.retirement = untilAborted(retirement, AbortSignal.timeout(SAVE_CHECK_MS)).catch(
      () => {},
    )
    pendingStartOffer.recheck()
  } else {
    void retirement
  }
}

/** Run only after this page knows starting won't silently replace a resumable game. */
export async function startAfterSaveCheck(
  start: () => void | Promise<unknown>,
  signal?: AbortSignal,
): Promise<void> {
  if (signal?.aborted) {
    return
  }
  cancelBrowserStart()
  const request: StartRequest = { decision: Promise.withResolvers<boolean>() }
  pending = request
  const locationAtStart = location.href
  const cancel = () => {
    if (request === pending) {
      cancelBrowserStart()
    }
  }
  const unsubscribe = subscribeRoute(() => {
    if (location.href !== locationAtStart) {
      cancel()
    }
  })
  signal?.addEventListener('abort', cancel, { once: true })

  try {
    for (;;) {
      const retirement = request.retirement
      await retirement
      const savedGame = await checkSavedGame()
      if (request !== pending || location.href !== locationAtStart) {
        return
      }
      if (request.retirement !== retirement) {
        continue
      }
      if (!savedGame?.saved) {
        break
      }
      request.decision = Promise.withResolvers<boolean>()
      publishOffer(savedGame)
      if (!(await request.decision.promise)) {
        return
      }
    }
    cancelBrowserStart()
    await start()
  } finally {
    cancel()
    unsubscribe()
    signal?.removeEventListener('abort', cancel)
  }
}

export function requestBrowserStart(config: GreStartConfig): Promise<void> {
  return startAfterSaveCheck(() => greSession.startBrowser(config))
}
