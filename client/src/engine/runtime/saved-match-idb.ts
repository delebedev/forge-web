/** Races a cancellable wait without leaving an abort listener behind. */
export async function untilAborted<T>(pending: Promise<T>, signal: AbortSignal): Promise<T> {
  let abort = () => {}
  const stopped = new Promise<never>((_, reject) => {
    abort = () => reject(signal.reason)
    if (signal.aborted) {
      abort()
    } else {
      signal.addEventListener('abort', abort, { once: true })
    }
  })
  try {
    return await Promise.race([stopped, pending])
  } finally {
    signal.removeEventListener('abort', abort)
  }
}

export function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'))
  })
}

export function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve()
    // Request errors bubble before the transaction aborts. At that point the
    // request may be the only one that knows it ran out of room.
    tx.onabort = tx.onerror = (event) =>
      reject(
        tx.error ??
          (event?.target as IDBRequest | null)?.error ??
          new Error('IndexedDB transaction failed'),
      )
  })
}

export const storageFull = (error: unknown) =>
  error instanceof DOMException && error.name === 'QuotaExceededError'
