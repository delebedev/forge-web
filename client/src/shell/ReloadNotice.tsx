import { useEffect, useSyncExternalStore } from 'react'
import { useGreSessionSnapshot } from '@engine/runtime/hooks'
import { liveRelease } from '@shared/release/live-release'
import { useRouter } from '@shared/router'
import { Button } from '@shared/ui/Button'
import styles from './ReloadNotice.module.css'

const subscribe = (listener: () => void) => liveRelease.subscribe(listener)
const stale = () => liveRelease.snapshot()

/**
 * Asks the player to reload once the site moved to a newer release. It checks on page changes
 * (at most once a minute) and each time the tab comes back into view, and waits while a game
 * is running.
 */
export function ReloadNotice() {
  const { path } = useRouter()
  const { browserPhase } = useGreSessionSnapshot()
  const olderRelease = useSyncExternalStore(subscribe, stale, stale)

  useEffect(() => {
    void liveRelease.check()
  }, [path])

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        void liveRelease.check(true)
      }
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [])

  if (!olderRelease || browserPhase === 'active' || browserPhase === 'recovering') {
    return null
  }
  return (
    <div className={styles.notice} role="alert">
      <p>Forge Web was updated. Reload the page to keep playing.</p>
      <Button size="compact" onClick={() => location.reload()}>
        Reload
      </Button>
    </div>
  )
}
