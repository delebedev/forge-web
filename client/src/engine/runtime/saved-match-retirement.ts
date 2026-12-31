import { localStore } from '@shared/browser-storage'
import type { SavedMatch, SavedMatchStorage } from './saved-match'

// This marker bridges an IndexedDB outage during a terminal exit. The database
// keeps the permanent match fence once it can commit the removal.
const retirementKey = (attemptId: string) => `forge:gre:retired:${attemptId}`

const SHORT_KEY = 'forge:gre:saveShort'

/** The browser stopped saving this attempt's moves: what it kept ends before the game did. */
export const markSaveShort = (attemptId: string) => localStore.setItem(SHORT_KEY, attemptId)

export const isSaveShort = (attemptId: string) => localStore.getItem(SHORT_KEY) === attemptId

export async function retireSavedMatch(
  storage: SavedMatchStorage,
  attemptId: string,
  after?: Promise<void>,
): Promise<void> {
  const key = retirementKey(attemptId)
  localStore.setItem(key, '1')
  await after
  await storage.remove(attemptId).then(
    () => localStore.removeItem(key),
    () => {},
  )
}

export async function readSavedMatch(storage: SavedMatchStorage): Promise<SavedMatch | null> {
  const saved = await storage.load()
  if (saved && localStore.getItem(retirementKey(saved.attemptId)) === '1') {
    await retireSavedMatch(storage, saved.attemptId)
    return null
  }
  return saved
}
