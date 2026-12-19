import { BROWSER_CHALLENGES } from './browser-challenges'
import type { PuzzleProgress } from './puzzle-progress'
import styles from './PuzzleResult.module.css'

export type PuzzleSolve = { firstSolve: boolean; tries: number; streak?: number }

/**
 * A puzzle's result in puzzle terms: solved or not, how, in how many tries, where the player stands in
 * the set, and one obvious next step.
 */
export function PuzzleResult({
  challengeId,
  solved,
  how,
  solve,
  daily,
  progress,
  next,
  onNext,
  onRetry,
  onOpen,
  links,
  onNavigate,
}: {
  challengeId: string
  solved: boolean
  how: string
  solve: PuzzleSolve | null
  daily: boolean
  progress: PuzzleProgress
  next: { id: string; name: string }
  onNext: () => void
  onRetry: () => void
  /** Opens a puzzle of the set by id: the dots are the way to choose one. */
  onOpen: (id: string) => void
  /** Ways out of the puzzle, owned by the challenge page; followed through the router, not a page load. */
  links: { href: string; label: string }[]
  onNavigate: (href: string) => void
}) {
  const index = BROWSER_CHALLENGES.findIndex((challenge) => challenge.id === challengeId)
  const name = BROWSER_CHALLENGES[index]?.name ?? 'Puzzle'
  const solvedCount = BROWSER_CHALLENGES.filter(
    (challenge) => progress[challenge.id]?.solved,
  ).length
  const streak = solved && daily && solve?.streak && solve.streak > 1 ? solve.streak : 0

  return (
    <div className={styles.result} data-solved={solved}>
      <p className={styles.eyebrow}>
        {daily ? 'Daily puzzle' : `Puzzle ${index + 1} of ${BROWSER_CHALLENGES.length}`} · {name}
      </p>
      <h2 id="match-outcome">{solved ? 'Solved' : 'Not solved yet'}</h2>
      {how && (
        <p id="match-outcome-detail" className={styles.how}>
          {how}
        </p>
      )}
      {solved && solve && (
        <p className={styles.tries}>
          {!solve.firstSolve
            ? 'Solved again'
            : solve.tries === 1
              ? 'First try'
              : `Solved in ${solve.tries} tries`}
          {streak > 0 && <> · {streak}-day streak</>}
        </p>
      )}

      <div className={styles.actions}>
        {solved ? (
          <>
            <button autoFocus className={styles.primary} type="button" onClick={onNext}>
              Next: {next.name}
            </button>
            <button className={styles.secondary} type="button" onClick={onRetry}>
              Retry
            </button>
          </>
        ) : (
          <>
            <button autoFocus className={styles.primary} type="button" onClick={onRetry}>
              Retry
            </button>
            <button className={styles.secondary} type="button" onClick={onNext}>
              Skip to {next.name}
            </button>
          </>
        )}
      </div>

      <div className={styles.set}>
        <ol aria-label={`${solvedCount} of ${BROWSER_CHALLENGES.length} puzzles solved`}>
          {BROWSER_CHALLENGES.map((challenge) => (
            <li key={challenge.id}>
              <button
                type="button"
                title={challenge.name}
                data-solved={Boolean(progress[challenge.id]?.solved)}
                aria-current={challenge.id === challengeId ? 'page' : undefined}
                aria-describedby={progress[challenge.id]?.solved ? 'puzzle-solved-mark' : undefined}
                onClick={() => (challenge.id === challengeId ? onRetry() : onOpen(challenge.id))}
              >
                {challenge.name}
              </button>
            </li>
          ))}
        </ol>
        <span id="puzzle-solved-mark" hidden>
          Solved
        </span>
        <p aria-hidden="true">
          {solvedCount === BROWSER_CHALLENGES.length
            ? `All ${solvedCount} solved`
            : `${solvedCount} of ${BROWSER_CHALLENGES.length} solved`}
          {daily && solved ? ' · a new daily tomorrow' : ''}
        </p>
      </div>
      <p className={styles.links}>
        {links.map((link) => (
          <a
            key={link.href}
            href={link.href}
            onClick={(event) => {
              if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) {
                return
              }
              event.preventDefault()
              onNavigate(link.href)
            }}
          >
            {link.label}
          </a>
        ))}
      </p>
    </div>
  )
}
