import { Button } from '@shared/ui/Button'
import { useOfflineFiles } from '@shared/pwa/use-offline-files'
import styles from './Table.module.css'

export function PrepareNearby() {
  const { status, download, prepare } = useOfflineFiles()
  if (!status || status === 'unavailable') {
    return null
  }
  const ready = status === 'ready'
  const refresh = status === 'refresh-needed'
  const saving = download === 'saving'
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
