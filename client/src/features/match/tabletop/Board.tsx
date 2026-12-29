import type { RecapLabel } from './playback'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { BoardSnapshot } from '@engine/runtime/snapshot'
import { finalBoardDetail, tableResult } from '@engine/state/gre-outcome'
import { discordLinkProps } from '@shared/community'
import {
  FriendOpeningWait,
  useKeptHand,
  waitingForFriendOpening,
} from '@features/match/board/FriendOpeningWait'
import { BoardSettings, useBoardView } from '@features/match/board/BoardSettings'
import { BoardConnectionDetails } from '@features/match/board/BoardConnectionDetails'
import { GameLogDrawer } from '@features/match/board/GameLogDrawer'
import { PhaseRail } from '@features/match/board/PhaseRail'
import { TableNotices } from '@features/match/board/TableNotices'
import { useFeedbackOpen } from '@shared/ui/FeedbackDialog'
import { useTablePeople } from '@features/match/people'
import { mountSurface } from './mount'
import {
  commanderNames,
  nameBinding,
  nameBoard,
  otherPeople,
  playerNames,
  turnText,
  winnerName,
} from './player-names'
import type { Commands, TableFrame } from './session'
import './surface.css'
import './seats.css'
import './zone-piles.css'
import './stack.css'
import './decisions.css'
import './fallback.css'
import './watch-only.css'
import styles from './Board.module.css'

export type BoardProps = {
  board: BoardSnapshot
  commands?: Commands
  interactive: boolean
  soloReview?: boolean
  replay?: boolean
  /**
   * A recorded game that nobody here plays. It leaves out the hand, the decision, the turn line and every control, and
   * takes no focus or keys; pointing at a card still shows it. With three or more players, each goes by their commander.
   */
  watchOnly?: boolean
  onStopPassing?: () => void
  stops?: Set<string>
  fullControl?: boolean
  onToggleStop?: (key: string) => void
  onFullControl?: (enabled: boolean) => void
  onBackToPlay?: () => void
  playAgainDisabled?: boolean
  onPlayAgain?: () => void
  context?: { label: string; objective: string; turns?: number }
  backLabel?: string
  playAgainLabel?: string
  outcomeExtra?: ReactNode
  /** Replaces the result dialog's heading, detail and actions; it must hold the `match-outcome` heading. */
  outcomeContent?: ReactNode
  /** How long a win stays on the board before the result opens, once its motion has played. */
  winHoldMs?: number
  extraSettings?: ReactNode
  tableControls?: ReactNode
  onReviewResult?: () => void
  onHistory?: TableFrame['onHistory']
  timeline?: ReactNode
  onReportBug?: () => void
  /** Stands on the table above everything the game draws, and under its dialogs. */
  visitor?: ReactNode
}

type Recap = { play: () => void; label: RecapLabel; anchor?: DOMRect }
function Surface({
  frame,
  silent,
  watchOnly,
  onRecap,
}: {
  frame: TableFrame
  silent: boolean
  watchOnly: boolean
  onRecap: (value: Recap | null) => void
}) {
  const element = useRef<HTMLDivElement>(null)
  const [fallback, setFallback] = useState(false)
  const renderer = useRef<ReturnType<typeof mountSurface> | null>(null)
  useLayoutEffect(() => {
    let shown: Recap['label'] | null = null
    const table = mountSurface(
      element.current!,
      silent,
      (available, anchor) => {
        if (shown === available) {
          return
        }
        shown = available
        onRecap(available ? { play: table.replay, label: available, anchor } : null)
      },
      fallback,
      () => setFallback(true),
    )
    renderer.current = table
    return () => {
      if (shown) {
        onRecap(null)
      }
      renderer.current = null
      table.dispose()
    }
  }, [silent, onRecap, fallback])
  useLayoutEffect(() => {
    const table = renderer.current
    // Nested card roots commit outside the parent React render. Only the
    // mounted table can receive a frame after navigation or recovery.
    queueMicrotask(() => {
      if (table && renderer.current === table) {
        table.update(frame)
      }
    })
  }, [frame, silent, fallback])
  // Inert leaves nothing on the table to click, focus or type at. Reading a card still follows the pointer.
  useEffect(() => {
    const board = element.current?.parentElement
    if (!watchOnly || !board) {
      return
    }
    const listening = new AbortController()
    for (const event of ['pointermove', 'pointerleave'] as const) {
      board.addEventListener(
        event,
        ({ clientX, clientY }) => renderer.current?.readAt(clientX, clientY),
        { signal: listening.signal },
      )
    }
    return () => listening.abort()
  }, [watchOnly])
  return <div className="tabletop-surface" inert={watchOnly} ref={element} />
}

export function EmptyPlaymat({ tableControls }: Pick<BoardProps, 'tableControls'>) {
  const view = useBoardView()
  return (
    <div className={styles.board} data-playmat={view.playmat}>
      <div className="tabletop-surface" aria-hidden="true" />
      {tableControls && (
        <div className={styles.options}>
          <BoardSettings links={tableControls} />
        </div>
      )}
    </div>
  )
}

export function Board({
  board: snapshot,
  commands,
  interactive,
  soloReview,
  replay = false,
  watchOnly = false,
  onStopPassing,
  stops,
  fullControl,
  onToggleStop,
  onFullControl,
  onBackToPlay,
  onPlayAgain,
  playAgainDisabled = false,
  context,
  backLabel = 'Back to Play',
  playAgainLabel = 'Play Again',
  outcomeExtra,
  outcomeContent,
  winHoldMs = 0,
  extraSettings,
  tableControls,
  onHistory,
  onReviewResult,
  timeline,
  onReportBug,
  visitor,
}: BoardProps) {
  const people = useTablePeople()
  const names = useMemo(
    () => (watchOnly ? commanderNames(snapshot) : playerNames(snapshot, people)),
    [snapshot, people, watchOnly],
  )
  const board = useMemo(() => {
    const named = nameBoard(snapshot, names)
    return watchOnly ? { ...named, hand: [] } : named
  }, [snapshot, names, watchOnly])
  const view = useBoardView()
  const [recap, setRecap] = useState<Recap | null>(null)
  const [gameLogOpen, setGameLogOpen] = useState(false)
  const yourTurn = board.activeSeatId === board.viewerSeatId
  const outcome = board.outcome
  const outcomeDialogRef = useRef<HTMLDialogElement>(null)
  const [inspectedResult, inspectResult] = useState<typeof outcome>(null)
  const writingFeedback = useFeedbackOpen()
  const canReview = Boolean(onHistory && timeline)
  function viewResult() {
    if (canReview) {
      onReviewResult?.()
    }
    inspectResult(outcome)
  }
  const canInspect = (!outcomeContent || canReview) && tableControls === undefined
  const inspecting = !!outcome && canInspect && inspectedResult === outcome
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
  useEffect(() => {
    const dialog = outcomeDialogRef.current
    if (!outcome || !interactive || !dialog || holdingWin || writingFeedback) {
      return
    }
    dialog.showModal()
    return () => {
      if (dialog.open) {
        dialog.close()
      }
    }
  }, [holdingWin, interactive, outcome, inspecting, writingFeedback])
  const canReset = context || board.currentGameType === 'puzzle'
  const canEndMatch =
    interactive &&
    Boolean(board.currentMatchId) &&
    !board.gameOver &&
    board.currentGameType !== 'puzzle' &&
    (!board.connectionClose || board.connectionClose.category === 'transient')
  // A table's names replace every "Your friend"; computer players answer their opening hands at once.
  const friend = tableControls !== undefined && !people
  const others = people ? otherPeople(board, people) : undefined
  const awaitsPeople = friend || !!others?.length
  const friendOpening = awaitsPeople && interactive && !replay && waitingForFriendOpening(board)
  const [binding, keptHand] = useKeptHand(
    awaitsPeople ? (commands?.binding ?? null) : null,
    board.turnNumber,
    board.currentMatchId,
  )
  const phases = (
    <PhaseRail
      seat={yourTurn ? 'self' : 'opponent'}
      friend={friend}
      taking={!!board.turnNumber}
      phaseName={board.phaseName}
      stepName={board.stepName}
      stops={stops ?? new Set()}
      interactive={!outcome && !!commands && !!onToggleStop}
      spectating={!interactive}
      onToggleStop={(key) => onToggleStop?.(key)}
    />
  )
  const control = interactive && !outcome && onFullControl && (
    <button
      type="button"
      aria-pressed={!!fullControl}
      disabled={!commands}
      onClick={() => onFullControl(!fullControl)}
    >
      Full control{fullControl ? ' · On' : ''}
    </button>
  )
  const answer = awaitsPeople ? binding : (commands?.binding ?? null)
  const namedAnswer = useMemo(() => nameBinding(answer, snapshot, board), [answer, snapshot, board])
  const frame = {
    onHistory,
    board,
    commands: outcome
      ? undefined
      : commands && namedAnswer !== commands.binding
        ? { ...commands, binding: namedAnswer }
        : commands,
    onStopPassing,
    replay,
    spectator: !interactive,
    view,
    friend,
    names,
  }
  // With two players the heading already says who won; with more, a loss does not.
  const result =
    outcome && names && board.seatBoards
      ? tableResult(outcome, winnerName(board, outcome, names))
      : undefined
  const resultDetail =
    result?.detail ??
    (!outcome || tableControls !== undefined
      ? undefined
      : context?.turns && outcome.viewerResult === 'loss'
        ? 'You did not find the win. Try again.'
        : finalBoardDetail(outcome, board.viewer.markers))
  return (
    <section
      className={styles.board}
      aria-label="Battlefield"
      data-board="true"
      data-final-board={(inspecting && canReview) || undefined}
      data-watch-only={watchOnly || undefined}
      data-challenge={context?.turns ? 'true' : undefined}
      data-replay={replay}
      data-player-count={board.seatBoards?.length ?? 2}
      data-commander-game={board.commanderGame || undefined}
      data-decision={commands || replay ? board.prompt?.kind : undefined}
      data-has-stack={board.stack.length > 0}
      data-has-priority={Boolean(commands && board.canPass)}
      data-turn={board.turnNumber}
      data-phase={board.phaseName + ' ' + board.stepName}
      data-priority={board.prioritySeatId}
      data-stack={board.stackCount}
      data-playmat={view.playmat}
      data-card-art={view.hideCardArt ? 'off' : 'on'}
      data-presentation-seq={board.presentation?.seq}
      data-win-hold={winHold}
    >
      <Surface
        key={board.currentMatchId}
        frame={frame}
        silent={!interactive}
        watchOnly={watchOnly}
        onRecap={setRecap}
      />
      {interactive && (onHistory || timeline) && recap?.label === 'Stop replay' && (
        <button
          type="button"
          className={styles.returnLive}
          onClick={recap.play}
          style={
            recap.anchor
              ? {
                  top: recap.anchor.top,
                  left: recap.anchor.left,
                  width: recap.anchor.width,
                  height: recap.anchor.height,
                }
              : undefined
          }
        >
          <span aria-hidden="true">← </span>
          {onHistory ? 'Back to game' : 'Back to practice'}
        </button>
      )}
      {visitor}
      {(!outcome || inspecting || !interactive) && timeline}
      <div className={styles.phases}>{phases}</div>
      <div className={styles.options}>
        {interactive && !onHistory && !timeline && recap?.label === 'Stop replay' && (
          <button className={styles.stopReplay} type="button" onClick={recap.play}>
            {recap.label}
          </button>
        )}
        {onReportBug && (
          <button
            className={styles.report}
            type="button"
            aria-haspopup="dialog"
            onClick={onReportBug}
          >
            Report a bug
          </button>
        )}
        {!watchOnly && (
          <BoardSettings
            links={
              <>
                {extraSettings}
                {onReportBug && (
                  <button
                    className={styles.mobileReport}
                    data-close-options
                    type="button"
                    aria-haspopup="dialog"
                    onClick={onReportBug}
                  >
                    Report a bug
                  </button>
                )}
                {tableControls}
                <div className={styles.actions}>
                  {!replay && onBackToPlay && (
                    <button data-close-options type="button" onClick={onBackToPlay}>
                      {context
                        ? backLabel
                        : canEndMatch
                          ? 'End Match'
                          : board.gameOver || board.connectionClose
                            ? backLabel
                            : 'Leave Match'}
                    </button>
                  )}
                  {!replay && canReset && onPlayAgain && !board.gameOver && (
                    <button data-close-options type="button" onClick={onPlayAgain}>
                      {playAgainLabel}
                    </button>
                  )}
                  {interactive && recap && recap.label !== 'Stop replay' && (
                    <button data-close-options type="button" onClick={recap.play}>
                      {recap.label}
                    </button>
                  )}
                  <button
                    data-close-options
                    type="button"
                    className={onHistory ? styles.logFallback : undefined}
                    aria-expanded={gameLogOpen}
                    onClick={() => setGameLogOpen(true)}
                  >
                    Game log
                  </button>
                  {control}
                </div>
                {interactive && stops && onToggleStop && (
                  <details className={styles.stops}>
                    <summary>Turn stops</summary>
                    {phases}
                  </details>
                )}
                {interactive && (
                  <div className={styles.support}>
                    <BoardConnectionDetails board={board} />
                    {onReportBug && (
                      <>
                        <a {...discordLinkProps('bug-report')}>Discord ↗</a>
                      </>
                    )}
                  </div>
                )}
              </>
            }
          />
        )}
      </div>
      {gameLogOpen && (
        <GameLogDrawer entries={board.gameLog ?? []} onClose={() => setGameLogOpen(false)} />
      )}

      {context && (
        <section className={styles.matchContext} aria-label="Puzzle objective">
          {board.seatBoards ? (
            <details>
              <summary>{context.label}</summary>
              <span>{context.objective}</span>
            </details>
          ) : (
            <>
              <strong>{context.label}</strong>
              <span>{context.objective}</span>
            </>
          )}
          {context.turns && board.turnNumber > 0 && !outcome && (
            <span className={styles.turnsLeft}>
              {Math.max(0, context.turns - board.turnNumber + 1)}{' '}
              {context.turns - board.turnNumber + 1 === 1 ? 'turn' : 'turns'} remaining
            </span>
          )}
        </section>
      )}

      {friendOpening && <FriendOpeningWait kept={keptHand} others={others} />}
      <TableNotices
        board={board}
        live={interactive && !replay}
        friend={friend}
        people={people}
        names={names}
        opening={friendOpening}
      />
      {!watchOnly && (
        <div className={styles.matchState} aria-label="Match status" role="status">
          <span>
            {board.turnNumber > 0
              ? `Turn ${board.turnNumber}`
              : board.prompt?.kind === 'mulligan' || friendOpening
                ? 'Opening hand'
                : 'Preparing game'}
          </span>
          <strong>
            {board.turnNumber === 0
              ? ''
              : interactive || soloReview
                ? turnText(board, friend, names)
                : yourTurn
                  ? 'Near side'
                  : 'Far side'}
          </strong>
          <span>
            {board.phaseName === '-' ? '' : board.phaseName.replace(/Main([12])/, 'Main $1')}
            {board.stepName && board.stepName !== '-' && board.stepName !== board.phaseName
              ? ` · ${board.stepName}`
              : ''}
          </span>
        </div>
      )}
      {/* Only for someone who played the game. A spectator has no "victory", and
          the surface hosting the feed names the decks instead. */}
      {outcome && interactive && holdingWin && (
        <button
          className={styles.outcomeHold}
          type="button"
          aria-label="Show the result"
          onClick={() => setRevealedOutcome(outcome)}
        />
      )}
      {inspecting &&
        interactive &&
        (canReview ? (
          <section className={styles.finalReview} aria-label="Final position">
            <strong>
              {result?.title ?? outcome.title} · Turn {board.turnNumber}
            </strong>
            <span>Pick a turn or a play to look back.</span>
            <button type="button" autoFocus onClick={() => inspectResult(null)}>
              Back to result
            </button>
          </section>
        ) : (
          <button
            type="button"
            autoFocus
            className={styles.result}
            onClick={() => inspectResult(null)}
          >
            Return to result
          </button>
        ))}
      {outcome && interactive && !holdingWin && !inspecting && (
        <div className={styles.outcomeScrim} data-outcome={outcome.viewerResult} aria-live="polite">
          <dialog
            ref={outcomeDialogRef}
            className={styles.outcomeBanner}
            onCancel={(event) => {
              event.preventDefault()
              if (canInspect) {
                viewResult()
              }
            }}
            aria-labelledby="match-outcome"
            aria-describedby={resultDetail === undefined ? undefined : 'match-outcome-detail'}
          >
            {outcomeContent}
            {!outcomeContent && <h2 id="match-outcome">{result?.title ?? outcome.title}</h2>}
            {!outcomeContent && resultDetail !== undefined && (
              <p id="match-outcome-detail">{resultDetail}</p>
            )}
            {outcomeExtra}
            {!outcomeContent && onBackToPlay && onPlayAgain && (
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
            {canInspect && (
              <button className={styles.inspect} type="button" onClick={() => viewResult()}>
                {canReview ? 'Review game' : 'View battlefield'}
              </button>
            )}
            <a className={styles.outcomeCommunity} {...discordLinkProps('post-game')}>
              Questions or ideas? Join the Discord ↗
            </a>
          </dialog>
        </div>
      )}
    </section>
  )
}
