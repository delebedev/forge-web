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
  const list = puzzles.filter((p) => filter === 'All' || p.difficulty === filter)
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
          <span>{done ? '✓ Daily solved' : 'Daily puzzle'}</span>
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
        <div className={styles.heading}>
          <h2>Spellbook</h2>
          <span>
            {solved} of {puzzles.length} solved
          </span>
        </div>
        <div className={styles.filters} role="group" aria-label="Difficulty">
          {levels.map((level) => (
            <button
              key={level}
              type="button"
              aria-pressed={filter === level}
              onClick={() =>
                navigate(
                  level === 'All' ? '/puzzles' : '/puzzles?level=' + encodeURIComponent(level),
                  true,
                )
              }
            >
              {level}
            </button>
          ))}
        </div>
        {list.map((p) => {
          const record = records[p.id]
          return (
            <a key={p.id} className={styles.row} href={browserChallengePath(p.id)} onClick={follow}>
              <span
                className={styles.art}
                style={{ backgroundImage: 'url("' + cover(p.cover) + '")' }}
              />
              <div>
                <strong>{p.name}</strong>
                <small>
                  {p.difficulty} · {p.turns === 1 ? '1 turn' : p.turns + ' turns'}
                  {p.id === today.id
                    ? ' · Today'
                    : record?.tries && !record.solved
                      ? ' · Tried'
                      : ''}
                </small>
              </div>
              {record?.solved ? (
                <span className={styles.solved} aria-label="Solved" role="img">
                  ✓
                </span>
              ) : (
                <span aria-hidden="true">›</span>
              )}
            </a>
          )
        })}
      </section>
    </div>
  )
}
