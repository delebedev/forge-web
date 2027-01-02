import { useEffect, useState, type MouseEvent } from 'react'
import { useRouter } from '@shared/router'
import { artCropUrl, scryfallUrl } from '@shared/cards/scryfall'
import type { PuzzleCatalog } from '@contract/wire-schemas'
import { Button } from '@shared/ui/Button'
import { LoadingStatus } from '@shared/ui/LoadingStatus'
import { puzzlePath } from './puzzle-path'
import { usePuzzleCatalog } from './puzzle-catalog'
import { hasCompletedDailyPuzzle } from './daily-progress'
import { nextUnsolvedPuzzle, puzzleProgress } from './puzzle-progress'
import styles from './PuzzleHome.module.css'

function cover(name: string) {
  return artCropUrl(scryfallUrl({ name }))
}

export function PuzzleHome() {
  const { catalog, failed, retry } = usePuzzleCatalog()
  if (catalog) {
    return <PuzzleLibrary catalog={catalog} />
  }
  if (failed) {
    return (
      <div className={styles.home}>
        <div role="alert">
          <p>The puzzle list could not be loaded.</p>
          <Button onClick={retry}>Try again</Button>
        </div>
      </div>
    )
  }
  return <LoadingStatus title="Opening puzzles" />
}

export function PuzzleLibrary({ catalog }: { catalog: PuzzleCatalog }) {
  const { navigate, query } = useRouter()
  const [, render] = useState(0)
  useEffect(() => {
    const refresh = () => render((previous) => previous + 1)
    window.addEventListener('storage', refresh)
    return () => window.removeEventListener('storage', refresh)
  }, [])
  const date = new Date(`${catalog.date}T00:00:00Z`)
  const { puzzles } = catalog
  const today = puzzles.find((p) => p.id === catalog.dailyId)
  if (!today) {
    return (
      <div className={styles.home}>
        <h1>Puzzles</h1>
        <p>No puzzles have been published yet.</p>
      </div>
    )
  }
  const done = hasCompletedDailyPuzzle(today.id, date)
  const records = puzzleProgress()
  const solved = puzzles.filter((p) => records[p.id]?.solved).length
  const next = nextUnsolvedPuzzle(puzzles, today.id, records)
  const levels = ['All', ...new Set(puzzles.map((p) => p.difficulty))]
  const filter = levels.find((level) => level === query.get('level')) ?? 'All'
  const browsing = query.has('level')
  const list = puzzles.filter((p) => filter === 'All' || p.difficulty === filter)
  const suggestions = puzzles
    .filter((p) => p.id !== today.id && (!done || p.id !== next?.id))
    .sort((a, b) => Number(!!records[a.id]?.solved) - Number(!!records[b.id]?.solved))
    .slice(0, 2)
  function gallery(items: typeof puzzles) {
    return (
      <div className={styles.gallery}>
        {items.map((p) => (
          <a
            key={p.id}
            className={styles.tile}
            data-solved={!!records[p.id]?.solved}
            href={puzzlePath(p.id)}
            onClick={follow}
            style={{ backgroundImage: 'url("' + cover(p.cover) + '")' }}
          >
            <strong>{p.name}</strong>
            <small>
              {p.difficulty} {records[p.id]?.solved && ' · Solved'}
            </small>
          </a>
        ))}
      </div>
    )
  }
  function follow(event: MouseEvent<HTMLAnchorElement>) {
    if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
      return
    }
    event.preventDefault()
    navigate(event.currentTarget.getAttribute('href')!)
  }
  return (
    <div className={styles.home}>
      <section
        className={styles.daily}
        aria-label="Daily puzzle"
        style={{ backgroundImage: 'url("' + cover(today.cover) + '")' }}
      >
        <div className={styles.date}>
          <span>{done ? 'Daily solved' : 'Daily puzzle'}</span>
          {date.toLocaleDateString('en-GB', {
            weekday: 'short',
            day: 'numeric',
            month: 'short',
            timeZone: 'UTC',
          })}
        </div>
        <div className={styles.story}>
          <h1>{today.name}</h1>
          <p>{today.mission}</p>
          <a
            className="public-primary"
            onClick={follow}
            href={puzzlePath((done && next ? next : today).id)}
          >
            {done ? (next ? 'Next: ' + next.name : 'Replay daily') : 'Play daily puzzle'}{' '}
            <span aria-hidden="true">→</span>
          </a>
          {done && next && (
            <a className={styles.replay} onClick={follow} href={puzzlePath(today.id)}>
              Replay daily
            </a>
          )}
        </div>
      </section>
      <section className={styles.book} aria-label="Puzzle library">
        {browsing ? (
          <>
            <div className={styles.heading}>
              <h2>Spellbook</h2>
              <button type="button" onClick={() => navigate('/puzzles')}>
                Back to picks
              </button>
            </div>
            <div className={styles.filters} role="group" aria-label="Difficulty">
              {levels.map((level) => (
                <button
                  key={level}
                  type="button"
                  aria-pressed={filter === level}
                  onClick={() => navigate('/puzzles?level=' + encodeURIComponent(level), true)}
                >
                  {level}
                </button>
              ))}
            </div>
            {gallery(list)}
            <p className={styles.count}>
              {solved} of {puzzles.length} solved
            </p>
          </>
        ) : (
          <>
            <div className={styles.heading}>
              <h2>Keep playing</h2>
              <button type="button" onClick={() => navigate('/puzzles?level=All')}>
                All puzzles <span aria-hidden="true">→</span>
              </button>
            </div>
            {gallery(suggestions)}
            <h2>Explore</h2>
            {Array.from(new Set(puzzles.map((p) => p.theme))).map((theme) => {
              const items = puzzles.filter((p) => p.theme === theme)
              const illustration =
                items.find((p) => p !== today && !suggestions.includes(p)) ?? items[0]!
              return (
                <details className={styles.collection} key={theme}>
                  <summary
                    style={{
                      backgroundImage:
                        'linear-gradient(90deg,#151211ed 0%,#15121144 76%,#151211aa),url("' +
                        cover(illustration.cover) +
                        '")',
                    }}
                  >
                    {theme}
                  </summary>
                  {gallery(items)}
                </details>
              )
            })}
          </>
        )}
      </section>
    </div>
  )
}
