import { createContext, useContext, useEffect, useState } from 'react'
import {
  nearbyOfflineStatus,
  prepareNearbyOffline,
  type NearbyOfflineStatus,
} from '@shared/pwa/nearby-offline'

export const OfflineFiles = createContext({
  status: () => nearbyOfflineStatus(),
  save: () => prepareNearbyOffline(),
})

export function useOfflineFiles() {
  const files = useContext(OfflineFiles)
  const [status, setStatus] = useState<NearbyOfflineStatus>()
  const [download, setDownload] = useState<'idle' | 'saving' | 'failed'>('idle')
  useEffect(() => {
    if (download === 'saving') {
      return
    }
    let latest = 0
    const check = () => {
      const turn = ++latest
      void files.status().then((value) => {
        if (turn === latest) {
          setStatus(value)
        }
      })
    }
    const checkWhenVisible = () => {
      if (document.visibilityState === 'visible') {
        check()
      }
    }
    check()
    window.addEventListener('online', check)
    document.addEventListener('visibilitychange', checkWhenVisible)
    return () => {
      latest++
      window.removeEventListener('online', check)
      document.removeEventListener('visibilitychange', checkWhenVisible)
    }
  }, [download, files])

  async function prepare() {
    setDownload('saving')
    try {
      await files.save()
      setStatus('ready')
      setDownload('idle')
    } catch {
      setDownload('failed')
    }
  }
  return { status, download, prepare }
}
