import { useEffect, useRef, useState } from 'react'
import {
  FRIEND_DRAFT_PATH,
  FriendDraftRoomSchema,
  type FriendDraftRoom,
} from '@contract/friend-draft-wire'

const POLL_MS = 750

class DraftRequestError extends Error {
  readonly status: number

  constructor(message: string, status: number) {
    super(message)
    this.status = status
  }
}

async function readRoom(path: string, options: RequestInit = {}): Promise<FriendDraftRoom> {
  const response = await fetch(FRIEND_DRAFT_PATH + path, { cache: 'no-store', ...options })
  const payload: unknown = await response.json().catch(() => null)
  if (!response.ok) {
    const error =
      payload && typeof payload === 'object' && 'error' in payload ? payload.error : null
    throw new DraftRequestError(
      typeof error === 'string' ? error : 'The draft service is unavailable.',
      response.status,
    )
  }
  return FriendDraftRoomSchema.parse(payload)
}

function post(body: object): RequestInit {
  return {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }
}

export function createFriendDraft(
  name: string,
  seats: number,
  packSets: FriendDraftRoom['packSets'],
) {
  return readRoom('', post({ name, seats, packSets }))
}

export function linkFriendDraftMatch(roomCode: string, tableCode: string) {
  return readRoom('/' + encodeURIComponent(roomCode) + '/match-table', post({ code: tableCode }))
}

export async function friendDraftAvailable(signal: AbortSignal): Promise<boolean> {
  const response = await fetch(FRIEND_DRAFT_PATH + '/status', { cache: 'no-store', signal })
  return response.ok && (await response.json()).enabled === true
}

/** The poll may overlap a click, but its response cannot replace a newer mutation. */
export function useFriendDraftRoom(code: string) {
  const [room, setRoom] = useState<FriendDraftRoom>()
  const [error, setError] = useState<string | null>(null)
  const [pollError, setPollError] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const [gone, setGone] = useState(false)
  const epoch = useRef(0)
  const writing = useRef(false)
  const roomPath = '/' + encodeURIComponent(code)

  useEffect(() => {
    const stop = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    async function poll() {
      const version = epoch.current
      if (!writing.current) {
        try {
          const next = await readRoom(roomPath, { signal: stop.signal })
          if (version === epoch.current && !writing.current && !stop.signal.aborted) {
            setRoom(next)
            setPollError(null)
          }
        } catch (reason) {
          if (stop.signal.aborted) {
            return
          }
          if (version === epoch.current) {
            setPollError(reason instanceof Error ? reason.message : 'Could not refresh the draft.')
            if (reason instanceof DraftRequestError && reason.status === 404) {
              setGone(true)
              return
            }
          }
        }
      }
      if (!stop.signal.aborted) {
        timer = setTimeout(() => void poll(), POLL_MS)
      }
    }
    void poll()
    return () => {
      stop.abort()
      clearTimeout(timer)
    }
  }, [roomPath])

  async function mutate(action: string, body: object) {
    if (writing.current) {
      return
    }
    writing.current = true
    epoch.current++
    setPending(true)
    setError(null)
    try {
      setRoom(await readRoom(roomPath + '/' + action, post(body)))
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not update the draft.')
    } finally {
      writing.current = false
      setPending(false)
    }
  }

  async function leave() {
    if (writing.current) {
      return false
    }
    writing.current = true
    epoch.current++
    setPending(true)
    try {
      const response = await fetch(FRIEND_DRAFT_PATH + roomPath, { method: 'DELETE' })
      if (!response.ok && response.status !== 404) {
        throw new Error('Could not leave the lobby.')
      }
      return true
    } catch {
      setError('Could not leave the lobby.')
      return false
    } finally {
      writing.current = false
      setPending(false)
    }
  }

  return { room, error: pollError ?? error, pending, gone, mutate, leave }
}
