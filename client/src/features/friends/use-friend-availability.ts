import { useEffect, useState } from 'react'
import { friendAccess } from './friend-access'

export function useFriendAvailability(check = true): boolean {
  const [available, setAvailable] = useState(false)
  useEffect(() => {
    if (!check) {
      return
    }
    const abort = new AbortController()
    void friendAccess('availability', abort.signal)
      .then(async (result) => {
        if (!abort.signal.aborted && result === 'unreachable') {
          const { hasSavedTable } = await import('@features/table/owned-save')
          result =
            hasSavedTable() ||
            (await import('@shared/pwa/nearby-offline').then((m) => m.nearbyOfflineStatus())) ===
              'ready'
        }
        if (!abort.signal.aborted) {
          setAvailable(result === true)
        }
      })
      .catch(() => {})
    return () => abort.abort()
  }, [check])
  return check && available
}
