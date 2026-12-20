import { useEffect, useState } from 'react'
import { FriendAvailabilitySchema } from '@contract/wire-schemas'
import { readJson } from '@shared/api/decoding'

export function useFriendAvailability(check = true): boolean {
  const [available, setAvailable] = useState(false)
  useEffect(() => {
    if (!check) {
      return
    }
    const abort = new AbortController()
    void fetch('/api/friends/availability', {
      signal: abort.signal,
      cache: 'no-store',
      credentials: 'omit',
    })
      .then(
        async (response) =>
          response.ok && (await readJson(response, FriendAvailabilitySchema)).enabled,
      )
      .then((enabled) => {
        if (!abort.signal.aborted) {
          setAvailable(enabled)
        }
      })
      .catch(() => {})
    return () => abort.abort()
  }, [check])
  return check && available
}
