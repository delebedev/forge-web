import { localStore } from '@shared/browser-storage'
export const SEEN_KEY_PREFIX = 'forge:whats-new:last-seen:'

type SeenStorage = Pick<Storage, 'getItem' | 'setItem'>

/** Account-local publication markers; blocked storage keeps them for the page. */
export class WhatsNewSeenState {
  private readonly storage: SeenStorage

  constructor(storage: SeenStorage = localStore) {
    this.storage = storage
  }

  hasSeen(accountId: string, latestDate: string): boolean {
    const seen = this.storage.getItem(this.keyForAccount(accountId))
    return Boolean(seen && seen >= latestDate)
  }

  markSeen(accountId: string, latestDate: string): void {
    const key = this.keyForAccount(accountId)
    const previous = this.storage.getItem(key)
    if (!previous || previous < latestDate) {
      this.storage.setItem(key, latestDate)
    }
  }

  keyForAccount(accountId: string): string {
    return `${SEEN_KEY_PREFIX}${accountId}`
  }
}
