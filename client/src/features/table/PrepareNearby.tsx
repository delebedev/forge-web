import { reportNearby } from '@engine/runtime/nearby-health'
import { useEffect, useState } from 'react'
import { Button } from '@shared/ui/Button'
import {
  nearbyOfflineStatus,
  nearbyOfflineSupported,
  prepareNearbyOffline,
  type NearbyOfflineStatus,
} from '@shared/pwa/nearby-offline'
import styles from './Table.module.css'

export function PrepareNearby() {
  const [status, setStatus] = useState<NearbyOfflineStatus>()
  const [download, setDownload] = useState<'idle' | 'saving' | 'failed'>('idle')
  useEffect(() => {
    if (download === 'saving' || !nearbyOfflineSupported()) {
      return
    }
    let latest = 0
    const check = () => {
      const turn = ++latest
      void nearbyOfflineStatus().then((value) => {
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
  }, [download])

  if (!status || status === 'unavailable') {
    return null
  }
  const ready = status === 'ready'
  const refresh = status === 'refresh-needed'
  const saving = download === 'saving'
  async function prepare() {
    const started = Date.now()
    setDownload('saving')
    try {
      await prepareNearbyOffline()
      setStatus('ready')
      setDownload('idle')
      reportNearby({ event: 'nearby.prepare', result: 'ready' }, started)
    } catch {
      setDownload('failed')
      reportNearby({ event: 'nearby.prepare', result: 'failed' }, started)
    }
  }
  return (
    <section className={styles.saved} aria-label="Forge Nearby offline">
      <h2>
        {ready
          ? 'Ready for offline play'
          : refresh
            ? 'Refresh Forge Nearby'
            : 'Take Forge Nearby offline'}
      </h2>
      <p>
        {ready
          ? 'Prepare the other device too. On the same Wi-Fi, open a table and choose Invite nearby. Your friend chooses Join nearby.'
          : refresh
            ? 'Finish any saved game before refreshing. Older games may need internet to reopen after the update. For a new game, refresh both devices.'
            : 'Save Forge on each device to start or reopen a game without internet. You’ll need the same Wi-Fi and a camera on each device.'}
      </p>
      <p>About 25 MB to download per device. Card art and account decks still need internet.</p>
      <div className={styles.actions}>
        <Button variant="secondary" disabled={saving} onClick={() => void prepare()}>
          {saving
            ? 'Saving Forge…'
            : ready || refresh
              ? 'Refresh offline files'
              : 'Prepare for offline play'}
        </Button>
      </div>
      {download === 'failed' && (
        <p role="alert">
          Couldn’t save Forge. Check your internet connection and free space, then try again.
        </p>
      )}
    </section>
  )
}
