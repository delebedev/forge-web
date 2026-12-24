import { useCallback, useEffect, useState } from 'react'
import { ReplayView } from './ReplayView'
import { CURATED_REPLAYS } from './curated-replays'
import styles from './CuratedReplays.module.css'

const RESULT_DWELL_MS = 3_000

/** The landing's recorded games, one after another; `active` false holds the current one still. */
export function CuratedReplays({ active }: { active: boolean }) {
  const [offset, setOffset] = useState(0)
  const [finished, setFinished] = useState(false)
  const sample = CURATED_REPLAYS[offset % CURATED_REPLAYS.length]!
  const complete = useCallback(() => setFinished(true), [])

  useEffect(() => {
    if (!finished || !active) {
      return
    }
    let timer: ReturnType<typeof setTimeout> | undefined
    function schedule() {
      clearTimeout(timer)
      if (!document.hidden) {
        timer = setTimeout(() => {
          setFinished(false)
          setOffset((value) => value + 1)
        }, RESULT_DWELL_MS)
      }
    }
    schedule()
    document.addEventListener('visibilitychange', schedule)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', schedule)
    }
  }, [finished, active])

  return (
    <section className={styles.viewer} aria-label="Continuous gameplay">
      <div className={styles.heading}>{sample.title}</div>
      <div className={styles.board}>
        <ReplayView key={sample.id} curated={sample} active={active} onComplete={complete} />
      </div>
    </section>
  )
}
