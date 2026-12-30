import { z } from 'zod'
import { PlayerLetterSchema, type PlayerLetter } from '@contract/wire-schemas'
import { apiBase } from '@shared/api/client'
import { sessionStore } from '@shared/browser-storage'
import { DEVICE_ID_HEADER, deviceId } from '@shared/device-id'

const LettersSchema = z.array(PlayerLetterSchema)

const REQUEST_MS = 10_000
const READ_RETRY_MS = [2_000, 10_000, 60_000]

/**
 * The oldest unread letter to this browser or the account signed in, or null. A failure is null too: nobody asked for
 * a letter, so nothing on the page may change because it could not be fetched. This is why it does not use the shared
 * client, which signs a player out on a 401 and reports what went wrong.
 */
export async function oldestLetter(signal: AbortSignal): Promise<PlayerLetter | null> {
  try {
    const response = await fetch(`${apiBase}/api/letters`, {
      credentials: 'include',
      headers: { [DEVICE_ID_HEADER]: deviceId() },
      signal: AbortSignal.any([signal, AbortSignal.timeout(REQUEST_MS)]),
    })
    if (!response.ok) {
      return null
    }
    const letters = LettersSchema.safeParse(await response.json())
    return letters.success ? (letters.data[0] ?? null) : null
  } catch {
    return null
  }
}

/** Keeps trying after the board is gone. If every try fails, the letter comes again in the next game. */
export async function markRead(id: string, waits: number[] = READ_RETRY_MS): Promise<void> {
  for (const wait of [...waits, null]) {
    try {
      const response = await fetch(`${apiBase}/api/letters/${encodeURIComponent(id)}/read`, {
        method: 'POST',
        credentials: 'include',
        headers: { [DEVICE_ID_HEADER]: deviceId() },
        keepalive: true,
      })
      if (response.status < 500) {
        return
      }
    } catch {
      // Offline: try again below.
    }
    if (wait !== null) {
      await new Promise((resolve) => setTimeout(resolve, wait))
    }
  }
}

const VISITED_KEY = 'forgeweb:familiar:visited'
const VISITED_KEPT = 20

function visitedMatches(): string[] {
  try {
    const stored: unknown = JSON.parse(sessionStore.getItem(VISITED_KEY) ?? '[]')
    return Array.isArray(stored) ? stored.filter((id) => typeof id === 'string') : []
  } catch {
    return []
  }
}

/** Reloading or reconnecting to a game does not bring him back to it. */
export const hasVisited = (matchId: string) => visitedMatches().includes(matchId)

export function rememberVisit(matchId: string): void {
  try {
    const kept = [...visitedMatches().filter((id) => id !== matchId), matchId].slice(-VISITED_KEPT)
    sessionStore.setItem(VISITED_KEY, JSON.stringify(kept))
  } catch {
    // Without storage he may come back after a reload.
  }
}
