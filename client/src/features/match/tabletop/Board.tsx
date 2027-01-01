import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { BoardSnapshot } from '@engine/runtime/snapshot'
import { MatchResult, useResultPresentation, type PuzzleOutcome } from './MatchResult'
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
import { useTablePeople } from '@features/match/people'
import { Surface, type Recap } from './Surface'
import {
  commanderNames,
  nameBinding,
  nameBoard,
  otherPeople,
  playerNames,
  turnText,
} from './player-names'
import type { Commands, TableFrame } from './session'
import './surface.css'
import './seats.css'
import './zone-piles.css'
import './stack.css'
import './decisions.css'
import './fallback.css'
import './watch-only.css'
import './touch.css'
import styles from './Board.module.css'

export type BoardProps = {
  board: BoardSnapshot
  commands?: Commands
  interactive: boolean
  onZoom?: (matchId: string, zoomed: boolean) => void
  soloReview?: boolean
  replay?: boolean
  /**
   * A recorded game that nobody here plays. It leaves out the hand, the decision, the turn line and every control, and
   * takes no focus or keys; pointing at a card still shows it. With three or more players, each goes by their commander.
   */
  watchOnly?: boolean
  showOptions?: boolean
  onStopPassing?: () => void
  stops?: Set<string>
  fullControl?: boolean
  onToggleStop?: (key: string) => void
  onFullControl?: (enabled: boolean) => void
  onBackToPlay?: () => void
  playAgainDisabled?: boolean
  onPlayAgain?: () => void
  context?: {
    label: string
    objective: string
    turns?: number
    brief?: { description: string; expanded: boolean }
  }
  backLabel?: string
  playAgainLabel?: string
  outcomeExtra?: ReactNode
  puzzleResult?: PuzzleOutcome
  /** How long a win stays on the board before the result opens, once its motion has played. */
  winHoldMs?: number
  extraSettings?: ReactNode
  privateTable?: { controls?: ReactNode } | undefined
  onReviewResult?: () => void
  onHistory?: TableFrame['onHistory']
  timeline?: ReactNode
  coach?: ReactNode
  onReportBug?: () => void
  /** Stands on the table above everything the game draws, and under its dialogs. */
  visitor?: ReactNode
}

function PuzzleBrief({ context }: { context: NonNullable<BoardProps['context']> }) {
  const ref = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    const section = ref.current!
    const board = section.parentElement!
    const reserve = () => board.style.setProperty('--brief-height', section.offsetHeight + 'px')
    const observer = new ResizeObserver(reserve)
    reserve()
    observer.observe(section)
    return () => {
      observer.disconnect()
      board.style.removeProperty('--brief-height')
    }
  }, [])
  return (
    <section ref={ref} className={styles.brief} aria-label="Puzzle objective">
      <details open={context.brief?.expanded}>
        <summary>
          {context.objective}
          <small>{context.brief?.expanded ? 'Details' : 'Hint'}</small>
        </summary>
        <div>
          <strong>{context.label}</strong> {context.brief?.description}
        </div>
      </details>
    </section>
  )
}

export function EmptyPlaymat({ tableControls }: { tableControls?: ReactNode }) {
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
  onZoom,
  soloReview,
  replay = false,
  watchOnly = false,
  showOptions = true,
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
  puzzleResult,
  winHoldMs = 420,
  extraSettings,
  privateTable,
  onHistory,
  onReviewResult,
  timeline,
  coach,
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
  const position = recap?.label === 'Stop replay' ? recap.position : undefined
  const turn = position?.turn ?? board.turnNumber
  const phase = position?.phaseName ?? board.phaseName
  const step = position?.step ?? board.stepName
  const yourTurn = position?.myTurn ?? board.activeSeatId === board.viewerSeatId
  const historyMode = position ? 'Replay' : soloReview ? 'Review' : undefined
  const outcome = board.outcome
  const [inspectedResult, inspectResult] = useState<typeof outcome>(null)
  const canReview = Boolean(onHistory && timeline)
  const canInspect = !privateTable && (!puzzleResult || canReview)
  const inspecting = !!outcome && canInspect && inspectedResult === outcome
  const presentation = useResultPresentation(board, interactive ? winHoldMs : 0)
  function inspectFinalBoard() {
    presentation.settle()
    if (canReview) {
      onReviewResult?.()
    }
    inspectResult(outcome)
  }
  const canReset = context || board.currentGameType === 'puzzle'
  const canEndMatch =
    interactive &&
    Boolean(board.currentMatchId) &&
    !board.gameOver &&
    board.currentGameType !== 'puzzle' &&
    (!board.connectionClose || board.connectionClose.category === 'transient')
  const others = people ? otherPeople(board, people) : []
  const awaitsPeople = others.length > 0
  const friendOpening = awaitsPeople && interactive && !replay && waitingForFriendOpening(board)
  const [binding, keptHand] = useKeptHand(
    awaitsPeople ? (commands?.binding ?? null) : null,
    board.turnNumber,
    board.currentMatchId,
  )
  const phases = (
    <PhaseRail
      seat={yourTurn ? 'self' : 'opponent'}
      taking={!!turn}
      phaseName={phase}
      stepName={step}
      stops={stops ?? new Set()}
      interactive={!position && !outcome && !!commands && !!onToggleStop}
      spectating={!interactive}
      onToggleStop={(key) => onToggleStop?.(key)}
    />
  )
  const control = interactive && !position && !outcome && onFullControl && (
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
  const frame = useMemo<TableFrame>(
    () => ({
      onHistory,
      board,
      commands: board.outcome
        ? undefined
        : commands && namedAnswer !== commands.binding
          ? { ...commands, binding: namedAnswer }
          : commands,
      onStopPassing,
      replay,
      spectator: !interactive,
      view,
      names,
    }),
    [onHistory, board, commands, namedAnswer, onStopPassing, replay, interactive, view, names],
  )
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
      data-has-priority={Boolean(!position && commands && board.canPass)}
      data-turn={turn}
      data-phase={phase + ' ' + step}
      data-priority={board.prioritySeatId}
      data-stack={board.stackCount}
      data-playmat={view.playmat}
      data-card-art={view.hideCardArt ? 'off' : 'on'}
      data-presentation-seq={board.presentation?.seq}
      data-win-hold={presentation.holding || undefined}
    >
      <Surface
        key={'surface-' + board.currentMatchId}
        frame={frame}
        silent={!interactive}
        watchOnly={watchOnly}
        onRecap={setRecap}
        matchId={board.currentMatchId}
        onZoom={onZoom}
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
      {!outcome && recap?.label !== 'Stop replay' && coach}
      {(!outcome || inspecting || !interactive) && timeline}
      <div className={styles.phases}>{phases}</div>
      <div className={styles.options}>
        {interactive && !onHistory && !timeline && recap?.label === 'Stop replay' && (
          <button className={styles.stopReplay} type="button" onClick={recap.play}>
            {recap.label}
          </button>
        )}
        {showOptions && onReportBug && (
          <button
            className={styles.report}
            type="button"
            aria-haspopup="dialog"
            onClick={onReportBug}
          >
            Report a bug
          </button>
        )}
        {showOptions && !watchOnly && (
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
                {privateTable?.controls}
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
                  {puzzleResult && canReview && outcome && !inspecting && (
                    <button type="button" data-close-options onClick={inspectFinalBoard}>
                      View final board
                    </button>
                  )}
                  {control}
                </div>
                {interactive && !position && stops && onToggleStop && (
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

      {context?.brief ? (
        <PuzzleBrief context={context} key={context.label} />
      ) : (
        context && (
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
            {context.turns && turn > 0 && !outcome && (
              <span className={styles.turnsLeft}>
                {Math.max(0, context.turns - turn + 1)}{' '}
                {context.turns - turn + 1 === 1 ? 'turn' : 'turns'} remaining
              </span>
            )}
          </section>
        )
      )}

      {friendOpening && !position && <FriendOpeningWait kept={keptHand} others={others} />}
      <TableNotices
        board={board}
        live={interactive && !replay && !position}
        people={people}
        names={names}
        opening={friendOpening}
      />
      {!watchOnly && (
        <div
          className={styles.matchState}
          aria-label="Match status"
          data-history-mode={historyMode}
          role="status"
        >
          <span>
            {historyMode && <b>{historyMode} · </b>}
            {turn > 0
              ? `Turn ${turn}`
              : (
                    position
                      ? position.promptKind === 'mulligan'
                      : board.prompt?.kind === 'mulligan' || friendOpening
                  )
                ? 'Opening hand'
                : 'Preparing game'}
          </span>
          <strong>
            {turn === 0
              ? ''
              : (position?.turnTitle ??
                (interactive || soloReview || (board.seatBoards && !yourTurn)
                  ? turnText(board, names)
                  : yourTurn
                    ? 'Near side'
                    : 'Far side'))}
          </strong>
          <span>
            {phase === '-' ? '' : phase.replace(/Main([12])/, 'Main $1')}
            {step && step !== '-' && step !== phase ? ` · ${step}` : ''}
          </span>
        </div>
      )}
      {/* Only for someone who played the game. A spectator has no "victory", and
          the surface hosting the feed names the decks instead. */}
      {outcome && interactive && presentation.holding && (
        <button
          className={styles.outcomeHold}
          type="button"
          aria-label="Show the result"
          onClick={presentation.settle}
        />
      )}
      {outcome && interactive && !presentation.holding && (
        <MatchResult
          board={board}
          names={names}
          canReview={canReview}
          inspecting={inspecting}
          onInspect={canInspect ? inspectFinalBoard : undefined}
          onReturn={() => inspectResult(null)}
          puzzle={puzzleResult}
          presentation={presentation}
          onReport={showOptions ? onReportBug : undefined}
          outcomeExtra={outcomeExtra}
          backLabel={backLabel}
          playAgainLabel={playAgainLabel}
          onBackToPlay={onBackToPlay}
          onPlayAgain={onPlayAgain}
          playAgainDisabled={playAgainDisabled}
        />
      )}
    </section>
  )
}
