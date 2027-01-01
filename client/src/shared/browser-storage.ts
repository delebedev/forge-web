/**
 * The browser's local and session storage, safe to call when the browser blocks them: an
 * embedded browser or blocked site data leaves `window.localStorage` null or throwing, and a
 * full or private-mode store throws on `setItem`. A write the browser refuses is kept for this
 * page instead, so nothing a player chooses is lost while the page lives.
 */
export type PageStorage = {
  getItem(key: string): string | null
  /** True when the browser kept the value; false when only this page holds it. */
  setItem(key: string, value: string): boolean
  removeItem(key: string): void
}

const pages: Map<string, string>[] = []

export function pageStorage(
  open: () => Storage | null | undefined,
): PageStorage & { keys(prefix: string): string[] } {
  // Values the browser refused to keep; they shadow the browser's copy for this page.
  const refused = new Map<string, string>()
  pages.push(refused)
  const browser = (): Storage | null => {
    try {
      return open() ?? null
    } catch {
      return null
    }
  }
  return {
    keys(prefix) {
      const keys = new Set([...refused.keys()].filter((key) => key.startsWith(prefix)))
      try {
        const storage = browser()
        for (let i = 0, length = storage?.length ?? 0; i < length; i += 1) {
          const key = storage!.key(i)
          if (key?.startsWith(prefix)) {
            keys.add(key)
          }
        }
      } catch {
        // The page-local values are still readable.
      }
      return [...keys]
    },
    getItem(key) {
      if (refused.has(key)) {
        return refused.get(key)!
      }
      try {
        return browser()?.getItem(key) ?? null
      } catch {
        return null
      }
    },
    setItem(key, value) {
      try {
        const storage = browser()
        if (storage) {
          storage.setItem(key, value)
          refused.delete(key)
          return true
        }
      } catch {
        // Kept for this page below.
      }
      refused.set(key, value)
      return false
    },
    removeItem(key) {
      refused.delete(key)
      try {
        browser()?.removeItem(key)
      } catch {
        // Nothing the browser holds can be read either.
      }
    },
  }
}

/** Whether this page holds a value the browser refused to keep, which a reload would lose. */
export function holdsRefusedWrites(): boolean {
  return pages.some((refused) => refused.size > 0)
}

export const localStore = pageStorage(() => globalThis.localStorage)
export const sessionStore = pageStorage(() => globalThis.sessionStorage)

/** Serializes a storage revision check and write across same-origin tabs. */
export async function lockStorage<T>(key: string, change: () => T): Promise<T> {
  let started = false
  try {
    const locks = globalThis.navigator?.locks
    if (locks) {
      return await locks.request(key, () => {
        started = true
        return change()
      })
    }
  } catch (error) {
    if (started) {
      throw error
    }
    // A browser that blocks site data can reject the lock before the callback.
    // The storage wrapper still keeps the result in this page.
  }
  return change()
}

/** Test seam: forget the writes only this page holds, as a new page load would. */
export function forgetPageWritesForTest(): void {
  for (const refused of pages) {
    refused.clear()
  }
}
