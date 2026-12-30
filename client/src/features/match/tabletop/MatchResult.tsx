import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactElement,
  type ReactNode,
} from 'react'
import { pendingStartOffer } from '@engine/runtime/browser-start-gate'
import type { BoardSnapshot } from '@engine/runtime/snapshot'
import { finalBoardDetail, tableResult } from '@engine/state/gre-outcome'
import { discordLinkProps } from '@shared/community'
import { useFeedbackOpen } from '@shared/ui/FeedbackDialog'
import { winnerName, type PlayerNames } from './player-names'
import styles from './Board.module.css'

/**
 * Content supplies the match-outcome heading and puzzle actions. A nonempty detail
 * must appear in match-outcome-detail so the dialog can reference its description.
 */
export type PuzzleOutcome = { content: ReactElement; detail: string }

export function useWinHold(board: BoardSnapshot, winHoldMs: number) {
  const outcome = board.outcome
  // A win is first seen on the board: the result waits for the last motion, then a short hold, or a tap.
  const [revealedOutcome, setRevealedOutcome] = useState<typeof outcome>(null)
  const holdingWin =
    outcome !== null &&
    outcome.viewerResult === 'win' &&
    winHoldMs > 0 &&
    revealedOutcome !== outcome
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
      () => setRevealedOutcome(outcome),
      presentationLagging ? winHoldMs * 3 : winHoldMs,
    )
    return () => window.clearTimeout(timer)
  }, [holdingWin, outcome, presentationLagging, winHoldMs])
  return { winHold, reveal: () => setRevealedOutcome(outcome) }
}

export function MatchResult({
  board,
  names,
  mode,
  inspecting,
  canReview,
  onInspect,
  onReturn,
  turns,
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
  turns?: number
  outcomeExtra?: ReactNode
  backLabel: string
  playAgainLabel: string
  onBackToPlay?: () => void
  onPlayAgain?: () => void
  playAgainDisabled: boolean
}) {
  const outcome = board.outcome
  const outcomeDialogRef = useRef<HTMLDialogElement>(null)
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
    if (!dialog || writingFeedback || resumeOfferOpen) {
      return
    }
    dialog.showModal()
    return () => {
      if (dialog.open) {
        dialog.close()
      }
    }
  }, [outcome, inspecting, writingFeedback, resumeOfferOpen])
  if (!outcome || resumeOfferOpen) {
    return null
  }
  if (puzzle && !inspecting) {
    return (
      <dialog
        open
        className={styles.puzzleFinish}
        aria-labelledby="match-outcome"
        aria-describedby={puzzle.detail ? 'match-outcome-detail' : undefined}
      >
        {puzzle.content}
      </dialog>
    )
  }
  // With two players the heading already says who won; with more, a loss does not.
  const result =
    names && board.seatBoards ? tableResult(outcome, winnerName(board, outcome, names)) : undefined
  const resultDetail =
    result?.detail ??
    (mode === 'private'
      ? undefined
      : turns && outcome.viewerResult === 'loss'
        ? 'You did not find the win. Try again.'
        : finalBoardDetail(outcome, board.viewer.markers))
  return (
    <>
      {inspecting &&
        (canReview ? (
          <section className={styles.finalReview} aria-label="Final position">
            <strong>
              {result?.title ?? outcome.title} · Turn {board.turnNumber}
            </strong>
            <span>Pick a turn or a play to look back.</span>
            <button type="button" autoFocus onClick={onReturn}>
              Back to result
            </button>
          </section>
        ) : (
          <button type="button" autoFocus className={styles.result} onClick={onReturn}>
            Return to result
          </button>
        ))}
      {!inspecting && (
        <div className={styles.outcomeScrim} data-outcome={outcome.viewerResult} aria-live="polite">
          <dialog
            ref={outcomeDialogRef}
            className={styles.outcomeBanner}
            onCancel={(event) => {
              event.preventDefault()
              onInspect?.()
            }}
            aria-labelledby="match-outcome"
            aria-describedby={resultDetail ? 'match-outcome-detail' : undefined}
          >
            <h2 id="match-outcome">{result?.title ?? outcome.title}</h2>
            {resultDetail !== undefined && <p id="match-outcome-detail">{resultDetail}</p>}
            {outcomeExtra}
            {onBackToPlay && onPlayAgain && (
              <div className={styles.outcomeActions}>
                <button
                  autoFocus
                  className={styles.outcomeSecondary}
                  type="button"
                  onClick={onBackToPlay}
                >
                  {backLabel}
                </button>
                <button
                  className={styles.outcomePrimary}
                  type="button"
                  disabled={playAgainDisabled}
                  onClick={onPlayAgain}
                >
                  {playAgainLabel}
                </button>
              </div>
            )}
            {onInspect && (
              <button className={styles.inspect} type="button" onClick={onInspect}>
                {canReview ? 'Review game' : 'View battlefield'}
              </button>
            )}
            <a className={styles.outcomeCommunity} {...discordLinkProps('post-game')}>
              Questions or ideas? Join the Discord ↗
            </a>
          </dialog>
        </div>
      )}
    </>
  )
}
