import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { pendingStartOffer } from '@engine/runtime/browser-start-gate'
import type { BoardSnapshot } from '@engine/runtime/snapshot'
import { resultSummary } from './result-summary'
import { discordLinkProps } from '@shared/community'
import { useFeedbackOpen } from '@shared/ui/FeedbackDialog'
import type { PlayerNames } from './player-names'
import boardStyles from './Board.module.css'
import styles from './MatchResult.module.css'

export type PuzzleOutcome = {
  label: string
  detail: string
  progress?: string
  actions: ReactNode
  embedded?: boolean
}

/** One entrance per result. A skip or a return from inspection goes straight to the resting state. */
export function useResultPresentation(board: BoardSnapshot, winHoldMs: number) {
  const outcome = board.outcome
  const [shown, setShown] = useState<{ outcome: typeof outcome; settled: boolean }>()
  const reduced =
    outcome &&
    typeof matchMedia !== 'undefined' &&
    matchMedia('(prefers-reduced-motion: reduce)').matches
  const holding = outcome?.viewerResult === 'win' && winHoldMs > 0 && shown?.outcome !== outcome
  const lagging = board.presentation?.lagging ?? false

  useEffect(() => {
    if (!holding) {
      return
    }
    // Restart the pause after the last move. A stalled presentation still gets a result.
    const timer = window.setTimeout(
      () => setShown({ outcome, settled: false }),
      lagging ? Math.max(3000, winHoldMs * 3) : winHoldMs,
    )
    return () => window.clearTimeout(timer)
  }, [holding, lagging, outcome, winHoldMs])

  const settled = winHoldMs === 0 || reduced || (shown?.outcome === outcome && shown.settled)
  return {
    holding,
    settled,
    settle: () => {
      if (holding || !settled) {
        setShown({ outcome, settled: true })
      }
    },
  }
}

export function MatchResult({
  board,
  names,
  puzzle,
  inspecting,
  canReview,
  onInspect,
  onReturn,
  presentation,
  onReport,
  outcomeExtra,
  backLabel,
  playAgainLabel,
  onBackToPlay,
  onPlayAgain,
  playAgainDisabled,
}: {
  board: BoardSnapshot
  names?: PlayerNames
  inspecting: boolean
  canReview: boolean
  onInspect?: () => void
  onReturn: () => void
  puzzle?: PuzzleOutcome
  presentation: ReturnType<typeof useResultPresentation>
  onReport?: () => void
  outcomeExtra?: ReactNode
  backLabel: string
  playAgainLabel: string
  onBackToPlay?: () => void
  onPlayAgain?: () => void
  playAgainDisabled: boolean
}) {
  const outcome = board.outcome
  const outcomeDialogRef = useRef<HTMLDialogElement>(null)
  const isPuzzle = Boolean(puzzle)
  const { settled, settle } = presentation
  const writingFeedback = useFeedbackOpen()
  const resumeOfferOpen =
    useSyncExternalStore(
      pendingStartOffer.subscribe,
      pendingStartOffer.snapshot,
      pendingStartOffer.snapshot,
    ) != null
  useEffect(() => {
    const dialog = outcomeDialogRef.current
    if (!dialog || writingFeedback || resumeOfferOpen) {
      return
    }
    const heading = dialog.querySelector('h2')
    if (isPuzzle) {
      heading?.focus({ preventScroll: true })
      return
    }
    // Give the result focus without selecting a follow-up action.
    heading?.setAttribute('autofocus', '')
    dialog.showModal()
    return () => {
      if (dialog.open) {
        dialog.close()
      }
    }
  }, [outcome, inspecting, writingFeedback, resumeOfferOpen, isPuzzle])
  if (!outcome || resumeOfferOpen) {
    return null
  }
  const won = outcome.viewerResult === 'win'
  const { title, detail, lossDetail, totals } = puzzle
    ? { title: won ? 'Solved' : 'Not solved yet', detail: puzzle.detail }
    : resultSummary(board, outcome, names)
  if (inspecting) {
    return canReview ? (
      <section
        className={boardStyles.finalReview}
        aria-label="Final position"
        data-loss-review={lossDetail ? '' : undefined}
      >
        <strong>
          {title} · Turn {board.turnNumber}
        </strong>
        {lossDetail && <div>{lossDetail}</div>}
        <span>Pick a turn or a play to look back.</span>
        <button type="button" autoFocus onClick={onReturn}>
          Back to result
        </button>
      </section>
    ) : (
      <button type="button" autoFocus className={boardStyles.result} onClick={onReturn}>
        Return to result
      </button>
    )
  }
  const motion = settled || (puzzle && !won) ? undefined : won ? 'win' : 'quiet'
  return (
    <dialog
      ref={outcomeDialogRef}
      open={puzzle ? true : undefined}
      className={styles.result}
      data-result={puzzle ? 'puzzle' : 'game'}
      data-outcome={outcome.viewerResult}
      data-enter={motion}
      onAnimationEnd={(event) => {
        if (event.target === event.currentTarget) {
          settle()
        }
      }}
      onClick={settle}
      onKeyDown={settle}
      onCancel={(event) => {
        event.preventDefault()
        onInspect?.()
      }}
      aria-labelledby="match-outcome"
      aria-describedby={detail ? 'match-outcome-detail' : undefined}
    >
      <div className={styles.body}>
        <div className={styles.story}>
          <div className={styles.label}>{puzzle?.label ?? gameLabel(board)}</div>
          <h2 id="match-outcome" tabIndex={-1}>
            {title}
          </h2>
          {detail && <p id="match-outcome-detail">{detail}</p>}
          {puzzle?.progress && <div className={styles.progress}>{puzzle.progress}</div>}
          {totals && (
            <dl className={styles.totals} aria-label="Commander damage">
              {totals.map(({ seat, name, damage, limit }) => (
                <div key={seat}>
                  <dt>{name}</dt>
                  <dd>
                    {damage}
                    <span> / {limit}</span>
                  </dd>
                </div>
              ))}
            </dl>
          )}
        </div>
      </div>
      <div className={styles.footer}>
        <div className={styles.actions}>
          {puzzle ? (
            puzzle.actions
          ) : (
            <>
              {outcomeExtra}
              {onBackToPlay && onPlayAgain && (
                <button type="button" onClick={onBackToPlay}>
                  {backLabel}
                </button>
              )}
              {onInspect && (
                <button className={styles.inspect} type="button" onClick={onInspect}>
                  {canReview ? 'Review game' : 'View battlefield'}
                </button>
              )}
              {onBackToPlay && onPlayAgain && (
                <button
                  data-primary=""
                  type="button"
                  disabled={playAgainDisabled}
                  onClick={onPlayAgain}
                >
                  {playAgainLabel}
                </button>
              )}
            </>
          )}
        </div>
        {!puzzle?.embedded && (
          <div className={styles.community}>
            <a {...discordLinkProps('post-game')}>
              <svg
                aria-hidden="true"
                viewBox="0 0 24 24"
                width="17"
                height="17"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinejoin="round"
              >
                <path d="M20.5 11a8 8 0 0 1-8 8H10l-6 3 1.2-5.4A8.2 8.2 0 0 1 3 11a8 8 0 0 1 8-8h1.5a8 8 0 0 1 8 8Z" />
                <path strokeLinecap="round" strokeWidth="2.3" d="M8 11h.05m3.75 0h.05m3.75 0h.05" />
              </svg>
              Join the Discord ↗
            </a>
            {onReport && (
              <button type="button" aria-haspopup="dialog" onClick={onReport}>
                Give feedback
              </button>
            )}
          </div>
        )}
      </div>
    </dialog>
  )
}

function gameLabel(board: BoardSnapshot) {
  const format = board.currentGameType === 'puzzle' ? 'Position' : board.currentGameType
  return (
    [format, board.turnNumber > 0 ? `Turn ${board.turnNumber}` : null]
      .filter(Boolean)
      .join(' · ') || 'Game over'
  )
}
