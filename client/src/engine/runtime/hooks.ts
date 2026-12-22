import { useEffect, useState, useSyncExternalStore } from 'react'
import { sessionStore } from '@shared/browser-storage'
import { createExternalStore } from '@shared/react/create-external-store'
import { GRE_UNAVAILABLE_KEY } from './gre-match'
import { greSession, type GreSessionSnapshot } from './gre-session'
import { greStore } from './gre-store'
import type { BoardSnapshot } from './snapshot'

const sessionExternal = createExternalStore(greSession)
const boardExternal = createExternalStore(greStore)

export function useGreSessionSnapshot(): GreSessionSnapshot {
  return useSyncExternalStore(
    sessionExternal.subscribe,
    sessionExternal.getSnapshot,
    sessionExternal.getSnapshot,
  )
}

/** Whether this setup page opened because a game could not be restored; it says so once. */
export function usePreviousGameUnavailable(): boolean {
  const [unavailable] = useState(() => sessionStore.getItem(GRE_UNAVAILABLE_KEY) === 'true')
  useEffect(() => {
    sessionStore.removeItem(GRE_UNAVAILABLE_KEY)
  }, [])
  return unavailable
}

export function useBoardSnapshot(): BoardSnapshot {
  return useSyncExternalStore(
    boardExternal.subscribe,
    boardExternal.getSnapshot,
    boardExternal.getSnapshot,
  )
}
