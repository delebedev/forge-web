import { useEffect, useState, type MouseEvent } from 'react'
import { useRouter } from '@shared/router'
import { artCropUrl, scryfallUrl } from '@shared/cards/scryfall'
import {
  BROWSER_CHALLENGES as puzzles,
  browserChallengePath,
  dailyBrowserChallengeId,
} from './browser-challenges'
import { hasCompletedDailyPuzzle } from './daily-progress'
import { nextUnsolvedPuzzle, puzzleProgress } from './puzzle-progress'
import styles from './PuzzleHome.module.css'

function cover(name: string) {
  return artCropUrl(scryfallUrl({ name }))
}

export function PuzzleHome() {
  const { navigate, query } = useRouter()
  const [date, setDate] = useState(() => new Date())
  useEffect(() => {
    const refresh = () => setDate(new Date())
    const timer = window.setTimeout(refresh, 86400000 - (date.getTime() % 86400000))
    window.addEventListener('focus', refresh)
    window.addEventListener('storage', refresh)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('focus', refresh)
      window.removeEventListener('storage', refresh)
    }
  }, [date])
  const today = puzzles.find((p) => p.id === dailyBrowserChallengeId(date))!
  const done = hasCompletedDailyPuzzle(date)
  const records = puzzleProgress()
  const solved = puzzles.filter((p) => records[p.id]?.solved).length
  const next = nextUnsolvedPuzzle(today.id, records)
  const levels = ['All', ...new Set(puzzles.map((p) => p.difficulty))]
  const filter = levels.find((level) => level === query.get('level')) ?? 'All'
  const browsing = query.has('level')
  const list = puzzles.filter((p) => filter === 'All' || p.difficulty === filter)
  const suggestions = [
    ...puzzles.slice(puzzles.indexOf(today) + 1),
    ...puzzles.slice(0, puzzles.indexOf(today)),
  ]
    .filter((p) => !done || p.id !== next.id)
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
            href={browserChallengePath(p.id)}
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
          <p>{today.objective}</p>
          <a
            className="public-primary"
            onClick={follow}
            href={browserChallengePath(done ? next.id : today.id)}
          >
            {done ? 'Next: ' + next.name : 'Play daily puzzle'} <span aria-hidden="true">→</span>
          </a>
          {done && (
            <a className={styles.replay} onClick={follow} href={browserChallengePath(today.id)}>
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
