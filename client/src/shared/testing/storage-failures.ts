/** Test seam: the ways a browser refuses storage, and a way to put one in place of the page's stores. */
export function memoryStorage(): Storage {
  const values = new Map<string, string>()
  return {
    get length() {
      return values.size
    },
    clear: () => values.clear(),
    key: (index) => [...values.keys()][index] ?? null,
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => void values.set(key, value),
    removeItem: (key) => void values.delete(key),
  }
}

function fullStorage(): Storage {
  const storage = memoryStorage()
  storage.setItem = () => {
    throw new DOMException('quota', 'QuotaExceededError')
  }
  return storage
}

/** Storage that is null (embedded browsers), throws on access (blocked site data), or throws on write (full). */
export const STORAGE_FAILURES: Record<string, () => Storage | null> = {
  'storage is null': () => null,
  'reading storage throws': () => {
    throw new DOMException('blocked', 'SecurityError')
  },
  'setItem throws': fullStorage,
}

/** Puts `open` behind `globalThis.localStorage` and `sessionStorage` until the returned restore runs. */
export function replaceBrowserStorage(open: () => Storage | null): () => void {
  const saved = (['localStorage', 'sessionStorage'] as const).map(
    (name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const,
  )
  for (const [name] of saved) {
    Object.defineProperty(globalThis, name, { configurable: true, get: open })
  }
  return () => {
    for (const [name, descriptor] of saved) {
      if (descriptor) {
        Object.defineProperty(globalThis, name, descriptor)
      } else {
        delete (globalThis as Record<string, unknown>)[name]
      }
    }
  }
}
