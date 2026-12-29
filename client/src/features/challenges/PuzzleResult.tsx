import styles from './PuzzleResult.module.css'

export type PuzzleSolve = { firstSolve: boolean; tries: number; streak?: number }

export function PuzzleResult({
  solved,
  how,
  solve,
  next,
  onNext,
  onRetry,
  home,
  onNavigate,
}: {
  solved: boolean
  how: string
  solve: PuzzleSolve | null
  next: { name: string }
  onNext: () => void
  onRetry: () => void
  home: string
  onNavigate: (href: string) => void
}) {
  const progress = [
    solve?.firstSolve && (solve.tries === 1 ? 'First try' : `Solved in ${solve.tries} tries`),
    solve?.streak && solve.streak > 1 && `${solve.streak}-day streak`,
  ]
    .filter(Boolean)
    .join(' · ')
  return (
    <div className={styles.result}>
      <h2 id="match-outcome">{solved ? 'Solved' : 'Not solved yet'}</h2>
      {solved && how && <p id="match-outcome-detail">{how}</p>}
      {solved && progress && <small>{progress}</small>}
      <button
        type="button"
        className={styles.primary}
        autoFocus
        onClick={solved ? onNext : onRetry}
      >
        {solved ? 'Next: ' + next.name : 'Retry'}
      </button>
      <div className={styles.links}>
        {solved && (
          <button type="button" onClick={onRetry}>
            Retry
          </button>
        )}
        <a
          href={home}
          onClick={(event) => {
            if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
              return
            }
            event.preventDefault()
            onNavigate(home)
          }}
        >
          Puzzles
        </a>
      </div>
    </div>
  )
}
