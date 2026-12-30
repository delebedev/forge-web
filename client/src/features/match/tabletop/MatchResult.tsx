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

export function useWinHold(board: BoardSnapshot, winHoldMs: number) {
  const outcome = board.outcome
  // A win is first seen on the board: the result waits for the last motion, then a short hold, or a tap.
  const [revealed, setRevealed] = useState<{ outcome: typeof outcome; skipped: boolean }>()
  const reduced =
    outcome?.viewerResult === 'win' &&
    typeof matchMedia !== 'undefined' &&
    matchMedia('(prefers-reduced-motion: reduce)').matches
  const holdingWin =
    outcome !== null &&
    outcome.viewerResult === 'win' &&
    winHoldMs > 0 &&
    !reduced &&
    revealed?.outcome !== outcome
  const presentationLagging = board.presentation?.lagging ?? false
  // What won is what the held board points at: the opponent's life, their empty library, or the life the
  // player kept.
  const winHold = !holdingWin
    ? undefined
    : (board.opponent?.lifeTotal ?? 1) <= 0
      ? 'life'
      : board.opponent?.libraryCount === 0
        ? 'library'
        : 'survived'
  useEffect(() => {
    if (!holdingWin) {
      return
    }
    // A board that never catches up still gets its result.
    const timer = window.setTimeout(
      () => setRevealed({ outcome, skipped: false }),
      presentationLagging ? winHoldMs * 3 : winHoldMs,
    )
    return () => window.clearTimeout(timer)
  }, [holdingWin, outcome, presentationLagging, winHoldMs])
  return {
    winHold,
    reveal: () => setRevealed({ outcome, skipped: true }),
    skipped: winHoldMs === 0 || reduced || (revealed?.outcome === outcome && revealed.skipped),
  }
}

export function MatchResult({
  board,
  names,
  mode,
  inspecting,
  canReview,
  onInspect,
  onReturn,
  settled,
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
  mode: 'private' | 'solo' | PuzzleOutcome
  settled: boolean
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
  const [finished, finish] = useState<typeof outcome>(null)
  const writingFeedback = useFeedbackOpen()
  const resumeOfferOpen =
    useSyncExternalStore(
      pendingStartOffer.subscribe,
      pendingStartOffer.snapshot,
      pendingStartOffer.snapshot,
    ) != null
  const puzzle = typeof mode === 'object' ? mode : undefined
  useEffect(() => {
    const dialog = outcomeDialogRef.current
    if (!dialog || typeof mode === 'object' || writingFeedback || resumeOfferOpen) {
      return
    }
    dialog.showModal()
    return () => {
      if (dialog.open) {
        dialog.close()
      }
    }
  }, [outcome, inspecting, writingFeedback, resumeOfferOpen, mode])
  if (!outcome || resumeOfferOpen) {
    return null
  }
  const summary = resultSummary(board, outcome, names)
  const won = outcome.viewerResult === 'win'
  const heading = puzzle ? (won ? 'Solved' : 'Not solved yet') : summary.title
  if (inspecting) {
    return canReview ? (
      <section className={boardStyles.finalReview} aria-label="Final position">
        <strong>
          {heading} · Turn {board.turnNumber}
        </strong>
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
  const detail = puzzle ? puzzle.detail : summary.detail
  const motion =
    settled || finished === outcome || (puzzle && !won) ? undefined : won ? 'win' : 'quiet'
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
          finish(outcome)
        }
      }}
      onPointerDown={() => finish(outcome)}
      onKeyDown={() => finish(outcome)}
      onCancel={(event) => {
        event.preventDefault()
        finish(outcome)
        onInspect?.()
      }}
      aria-labelledby="match-outcome"
      aria-describedby={detail ? 'match-outcome-detail' : undefined}
    >
      <div className={styles.body}>
        <div className={styles.story}>
          <div className={styles.label}>{puzzle?.label ?? gameLabel(board)}</div>
          <h2 id="match-outcome">{heading}</h2>
          {detail && <p id="match-outcome-detail">{detail}</p>}
          {puzzle?.progress && <div className={styles.progress}>{puzzle.progress}</div>}
          {!puzzle && summary.totals && (
            <dl className={styles.totals} aria-label="Commander damage">
              {summary.totals.map(({ seat, name, damage, limit }) => (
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
                <button autoFocus type="button" onClick={onBackToPlay}>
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
