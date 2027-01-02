export type PuzzleSolve = { firstSolve: boolean; tries: number; streak?: number }

export function puzzleProgressLine(solve: PuzzleSolve | null) {
  return [
    solve?.firstSolve && (solve.tries === 1 ? 'First try' : `Solved in ${solve.tries} tries`),
    solve?.streak && solve.streak > 1 && `${solve.streak}-day streak`,
  ]
    .filter(Boolean)
    .join(' · ')
}

export function PuzzleActions({
  solved,
  next,
  onNext,
  onRetry,
  home,
  onNavigate,
}: {
  solved: boolean
  next: { name: string } | null
  onNext: () => void
  onRetry: () => void
  home: string
  onNavigate: (href: string) => void
}) {
  return (
    <>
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
      {solved && next && (
        <button type="button" onClick={onRetry}>
          Retry
        </button>
      )}
      <button type="button" data-primary="" onClick={solved && next ? onNext : onRetry}>
        {solved && next ? 'Next: ' + next.name : 'Retry'}
      </button>
    </>
  )
}
