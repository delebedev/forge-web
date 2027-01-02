import { useEffect, useState } from 'react'
import { Replay } from '@features/replay/Replay'
import { InteractionCatalogue } from './InteractionCatalogue'
import { momentPath, recentMoments, type Moment } from './moments'
import styles from './BoardReview.module.css'

export default function BoardReview({ moment }: { moment: string | null }) {
  if (moment) {
    return <SavedMoment key={moment} id={moment} />
  }
  const recent = recentMoments()
  return (
    <main className={'public-theme ' + styles.page}>
      <div className={styles.inner}>
        <header>
          <h1>Board review</h1>
          <a href="/play/game">Play a game ›</a>
        </header>
        {recent.length > 0 && (
          <section>
            <h2>Recent replays on this device</h2>
            {recent.map((entry) => (
              <a className={styles.row} key={entry.id} href={momentPath(entry.id)}>
                <span>{entry.label}</span>
                <time>{new Date(entry.time).toLocaleString()}</time>
              </a>
            ))}
          </section>
        )}
        <InteractionCatalogue />
        <footer>Build {__GIT_SHA__} · In a solo game, open settings and choose Save moment.</footer>
      </div>
    </main>
  )
}

function SavedMoment({ id }: { id: string }) {
  const [moment, setMoment] = useState<Moment | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    async function open() {
      try {
        const response = await fetch('/dev/moments/' + encodeURIComponent(id) + '.json', {
          signal: controller.signal,
        })
        if (!response.ok) {
          throw new Error()
        }
        const value = await response.json()
        if (value?.source !== 'board-review' || !value.review) {
          throw new Error()
        }
        setMoment(value)
      } catch {
        if (!controller.signal.aborted) {
          setFailed(true)
        }
      }
    }
    void open()
    return () => controller.abort()
  }, [id])
  if (moment?.review.fullGame) {
    return (
      <main className={'public-theme ' + styles.replay}>
        <Replay recording={moment} />
      </main>
    )
  }
  return (
    <main className={'public-theme ' + styles.replay}>
      <header>
        <a href="/dev/board">‹ Board review</a>
        <span>
          {moment ? moment.label : failed ? 'Replay unavailable or expired' : 'Opening replay…'}
        </span>
      </header>
      {moment && <Replay recording={moment} startAtEnd />}
    </main>
  )
}
