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
    let active = true
    if (nearbyOfflineSupported()) {
      void nearbyOfflineStatus().then((value) => {
        if (active) {
          setStatus(value)
        }
      })
    }
    return () => {
      active = false
    }
  }, [])

  if (!status || status === 'unavailable') {
    return null
  }
  const ready = status === 'ready'
  const saving = download === 'saving'
  async function prepare() {
    setDownload('saving')
    try {
      await prepareNearbyOffline()
      setStatus('ready')
      setDownload('idle')
    } catch {
      setDownload('failed')
    }
  }
  return (
    <section className={styles.saved} aria-label="Forge Nearby offline">
      <h2>{ready ? 'Ready for offline play' : 'Take Forge Nearby offline'}</h2>
      <p>
        {ready
          ? 'Prepare the other device too. To return to a saved game, open Forge on both devices and reconnect over the same Wi-Fi.'
          : 'Save Forge on each device to reopen a game without internet. You’ll need the same Wi-Fi and a camera on each device.'}
      </p>
      <p>About 20 MB per device. Card art and account decks still need internet.</p>
      <div className={styles.actions}>
        <Button variant="secondary" disabled={saving} onClick={() => void prepare()}>
          {saving ? 'Saving Forge…' : ready ? 'Refresh offline files' : 'Prepare for offline play'}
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
