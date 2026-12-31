import { useEffect, useSyncExternalStore } from 'react'
import { useGreSessionSnapshot } from '@engine/runtime/hooks'
import { cx } from '@shared/react/cx'
import { featureGates } from '@shared/release/feature-gates'
import { liveRelease } from '@shared/release/live-release'
import { useRouter } from '@shared/router'
import { Button } from '@shared/ui/Button'
import styles from '@shared/ui/BottomNotice.module.css'

/** How often a page that stays open asks for the live release. */
const WATCH_MS = 5 * 60_000

const subscribe = (listener: () => void) => liveRelease.subscribe(listener)
const mustReload = () => liveRelease.snapshot()

function check(force = false): void {
  void liveRelease.check(force)
  void featureGates.check(force)
}

/**
 * Watches for a newer release, so the next move to another page can take it: it checks on page
 * changes (at most once a minute), each time the tab comes back into view and now and then while
 * it stays there. It asks the player to reload only when this older page can no longer go on, and
 * waits while a game is running. The same checks hear that a feature was stopped (docs/feature-gates.md).
 */
export function ReloadNotice() {
  const { path } = useRouter()
  const { browserPhase } = useGreSessionSnapshot()
  const stuck = useSyncExternalStore(subscribe, mustReload, mustReload)

  useEffect(() => {
    check()
  }, [path])

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        check(true)
      }
    }
    const watch = setInterval(() => {
      if (document.visibilityState === 'visible') {
        check()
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
    <div className={cx(styles.notice, styles.reload)} role="alert">
      <p>Forge was updated. Reload to continue.</p>
      <Button size="compact" onClick={() => location.reload()}>
        Reload
      </Button>
    </div>
  )
}
