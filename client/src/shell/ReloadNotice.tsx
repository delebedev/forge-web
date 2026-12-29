import { useEffect, useSyncExternalStore } from 'react'
import { useGreSessionSnapshot } from '@engine/runtime/hooks'
import { liveRelease } from '@shared/release/live-release'
import { useRouter } from '@shared/router'
import { Button } from '@shared/ui/Button'
import styles from '@shared/ui/BottomNotice.module.css'

/** How often a page that stays open asks for the live release. */
const WATCH_MS = 5 * 60_000

const subscribe = (listener: () => void) => liveRelease.subscribe(listener)
const mustReload = () => liveRelease.snapshot()

/**
 * Watches for a newer release, so the next move to another page can take it: it checks on page
 * changes (at most once a minute), each time the tab comes back into view and now and then while
 * it stays there. It asks the player to reload only when this older page can no longer go on, and
 * waits while a game is running.
 */
export function ReloadNotice() {
  const { path } = useRouter()
  const { browserPhase } = useGreSessionSnapshot()
  const stuck = useSyncExternalStore(subscribe, mustReload, mustReload)

  useEffect(() => {
    void liveRelease.check()
  }, [path])

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        void liveRelease.check(true)
      }
    }
    const watch = setInterval(() => {
      if (document.visibilityState === 'visible') {
        void liveRelease.check()
      }
    }, WATCH_MS)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      clearInterval(watch)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [])

  if (!stuck || browserPhase === 'active' || browserPhase === 'recovering') {
    return null
  }
  return (
    <div className={styles.notice} role="alert">
      <p>Forge Web was updated and this page no longer works. Reload it to go on.</p>
      <Button size="compact" onClick={() => location.reload()}>
        Reload
      </Button>
    </div>
  )
}
