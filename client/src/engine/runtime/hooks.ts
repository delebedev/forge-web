import { useEffect, useState, useSyncExternalStore } from 'react'
import { createExternalStore } from '@shared/react/create-external-store'
import { clearPreviousGameNotice, previousGameNotice } from './gre-match'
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

/** Why this page opened instead of the player's game, if it did; the page says so once. */
export function usePreviousGameNotice(): string | null {
  const [notice] = useState(previousGameNotice)
  useEffect(clearPreviousGameNotice, [])
  return notice
}

export function useBoardSnapshot(): BoardSnapshot {
  return useSyncExternalStore(
    boardExternal.subscribe,
    boardExternal.getSnapshot,
    boardExternal.getSnapshot,
  )
}
