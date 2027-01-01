import { OptionRow } from './board/OptionRow'
import { useInstallAfterPlay } from '@shared/pwa/install'
import { ForgeHint } from './ForgeHint'
import guideStyles from './GameReview.module.css'
import { GameLoading, TableLoading } from './GameLoading'
import { statsId } from '@shared/observability/analytics'
import { reviewEvents } from '@shared/observability/analytics-review'
import { pauseSessionReplay } from '@shared/observability/session-replay'
import { TurnStrip } from './TurnStrip'
import { timelineTurns, turnPreview } from './timeline-turns'
import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { priority } from '@engine/priority/priority'
import { recordCourseResult } from '@shared/api/course-records'
import {
  currentBrowserPreflight,
  reportUnsupportedBrowser,
  UPDATE_BROWSER,
  UPDATE_BROWSER_STEPS,
} from '@engine/worker/browser-support'
import { greSession, type GreSessionSnapshot } from '@engine/runtime/gre-session'
import { liveMatchMarkers } from '@engine/runtime/browser-match-marker'
import { launchFailure, launchFailureTitle, type LaunchError } from './launch-failure'
import { greStore } from '@engine/runtime/gre-store'
import { boardCommands } from './board-commands'

import { useBoardSnapshot } from '@engine/runtime/hooks'
import type { GreStartConfig } from '@engine/runtime/start'
import { useBoardReport } from './useBoardReport'
import { cx } from '@shared/react/cx'
import { Board, type BoardProps, EmptyPlaymat } from './tabletop/Board'
import { leftOutcome } from './tabletop/result-summary'
import { BoardFamiliar } from './familiar/BoardFamiliar'
import { usePrioritySnapshot } from './priority-runtime'
import styles from './GrePlay.module.css'
import { BrowserStoppedPanel } from './BrowserStoppedPanel'

const GameReview = lazy(() => import('./GameReview'))
const SaveMoment =
  import.meta.env.MODE === 'board-review' ? lazy(() => import('@features/dev/SaveMoment')) : null

function isAbortError(error: unknown): boolean {
  return (
    typeof error === 'object' && error !== null && 'name' in error && error.name === 'AbortError'
  )
}

export type EmbedState =
  | { phase: 'loading'; progress: GreSessionSnapshot['browserProgress']; status: string }
  | { phase: 'ready' | 'error' }

export function GrePlay({
  onEmbedState,
  initialConfig = null,
  autoStart = false,
  launchKey = 0,
  showDeckConfig = true,
  spectator = false,
  eyebrow = '',
  title = 'Match',
  showHeader = true,
  showHeaderActions = true,
  onMatchStarted,
  onBackToPlay,
  onPlayAgain,
  onRecoverBrowser,
  onReloadPage,
  browserRecovered = false,
  browserSteppedBack = false,
  browserRecoveryFailed = false,
  browserPhase = 'idle',
  browserProgress,
  browserStatus,
  browserError = '',
  playAgainLabel,
  outcomeExtra,
  puzzleBrief,
  puzzleResult,
  winHoldMs,
  privateTable,
  backLabel,
}: {
  /** The host supplies the loading surface, objective and navigation around the board. */
  onEmbedState?: (state: EmbedState) => void
  initialConfig?: GreStartConfig | null
  autoStart?: boolean
  launchKey?: number
  showDeckConfig?: boolean
  spectator?: boolean
  eyebrow?: string
  title?: string
  showHeader?: boolean
  showHeaderActions?: boolean
  onMatchStarted?: (matchId: string) => void
  onBackToPlay?: () => void | Promise<unknown>
  onPlayAgain?: () => void | Promise<unknown>
  onRecoverBrowser?: () => Promise<unknown>
  /** The live engine refused this page as older; reloads it to continue the start. */
  onReloadPage?: () => void
  browserRecovered?: boolean
  browserSteppedBack?: boolean
  browserRecoveryFailed?: boolean
  browserPhase?: GreSessionSnapshot['browserPhase'] | 'opening-puzzle'
  browserProgress?: GreSessionSnapshot['browserProgress']
  browserStatus?: string
  browserError?: string
  playAgainLabel?: string
  outcomeExtra?: ReactNode
  puzzleBrief?: NonNullable<BoardProps['context']>['brief']
  puzzleResult?: BoardProps['puzzleResult']
  winHoldMs?: number
  privateTable?: BoardProps['privateTable'] & {
    closed?: boolean
    /** Nothing sent now would reach the game, so the board takes no choices. */
    held?: boolean
  }
  backLabel?: string
}) {
  // With `rr-block` on the board and its review, keeps the game out of session replay.
  useLayoutEffect(pauseSessionReplay, [])
  const liveBoard = useBoardSnapshot()
  const [launchError, setLaunchError] = useState<LaunchError | null>(null)
  const board =
    browserPhase === 'left' ? { ...liveBoard, gameOver: true, outcome: leftOutcome } : liveBoard
  const waitingForBrowserState =
    (browserPhase === 'active' || (browserPhase === 'idle' && !!initialConfig)) &&
    !board.boardReady &&
    !board.gameOver &&
    !board.connectionClose
  const showEmptyPlaymat =
    waitingForBrowserState ||
    browserPhase === 'preparing' ||
    browserPhase === 'opening-puzzle' ||
    browserPhase === 'recovering' ||
    (!board.boardReady && (browserPhase === 'failed' || !!launchError))
  const priorityState = usePrioritySnapshot()
  const [acknowledgedRecovery, setAcknowledgedRecovery] = useState('')
  const showRecoveryNotice =
    (browserRecovered || browserSteppedBack) && acknowledgedRecovery !== initialConfig?.matchId

  const interactive = !spectator
  const sessionActive =
    interactive &&
    !privateTable?.held &&
    !showRecoveryNotice &&
    board.connected &&
    !board.gameOver &&
    !board.connectionClose
  const inputEnabled = sessionActive && board.presentation?.lagging !== true
  const embedded = !showDeckConfig || board.connected
  const startLabel = board.gameOver
    ? (board.outcome?.title ?? 'Game over')
    : board.connected
      ? 'Game running'
      : board.status === 'starting game'
        ? 'Starting...'
        : 'Start game'

  const [seat1Deck, setSeat1Deck] = useState('60 Plains')
  const [seat2Deck, setSeat2Deck] = useState('60 Plains')
  // A browser that cannot run the engine never starts one, also when a stopped match restarts;
  // the panel below says why.
  const [preflight] = useState(currentBrowserPreflight)
  const unsupported = autoStart ? preflight : null
  const [leaveError, setLeaveError] = useState<string | null>(null)
  const loadFailed = !!(
    unsupported ||
    launchError ||
    leaveError ||
    browserPhase === 'failed' ||
    browserPhase === 'lost'
  )
  useEffect(() => {
    if (!onEmbedState) {
      return
    }
    if (loadFailed) {
      onEmbedState({ phase: 'error' })
    } else if (showEmptyPlaymat) {
      onEmbedState({ phase: 'loading', progress: browserProgress, status: browserStatus ?? '' })
    } else {
      onEmbedState({ phase: 'ready' })
    }
  }, [onEmbedState, loadFailed, showEmptyPlaymat, browserProgress, browserStatus])
  const [courseResult, setCourseResult] = useState<{ wins: number; losses: number } | null>(null)
  const [courseError, setCourseError] = useState('')
  const [courseRetry, setCourseRetry] = useState(0)
  const outcome = liveBoard.gameOver ? liveBoard.outcome?.viewerResult : undefined
  useEffect(() => {
    const event = initialConfig?.courseEvent
    const game = initialConfig?.courseGame
    const seed = initialConfig?.courseSeed ?? null
    if (!event || game == null || (outcome !== 'win' && outcome !== 'loss')) {
      return
    }
    let active = true
    setCourseResult(null)
    setCourseError('')
    void recordCourseResult(event, seed, game, outcome === 'win').then(
      (course) => {
        if (active) {
          setCourseResult(course)
        }
      },
      (error: unknown) => {
        if (active) {
          setCourseError(error instanceof Error ? error.message : String(error))
        }
      },
    )
    return () => {
      active = false
    }
  }, [
    initialConfig?.courseEvent,
    initialConfig?.courseGame,
    initialConfig?.courseSeed,
    outcome,
    courseRetry,
  ])
  const hasCourseResult = !!initialConfig?.courseEvent && liveBoard.gameOver && outcome !== 'draw'
  const courseUnsaved = hasCourseResult && !courseResult
  const courseOutcomeUnknown = !outcome || outcome === 'unknown'
  const autoStartSent = useRef<number | null>(null)
  const puzzle = initialConfig?.puzzleText ?? ''
  const reportBug = useBoardReport(board)
  useInstallAfterPlay(liveBoard, interactive, !!puzzle)

  async function startGreGame(config: GreStartConfig, signal?: AbortSignal): Promise<void> {
    const matchId = await greSession.connectBrowser(config, signal)
    onMatchStarted?.(matchId)
  }

  function leaveGame(): void {
    if (!onBackToPlay) {
      return
    }
    if (
      courseUnsaved &&
      !window.confirm('This course result has not been saved. Leave without saving it?')
    ) {
      return
    }
    setLeaveError(null)
    void Promise.resolve()
      .then(onBackToPlay)
      .catch((error: unknown) => {
        setLeaveError(error instanceof Error ? error.message : 'Could not leave the match')
      })
  }

  function restartGame(): void {
    if (!onPlayAgain || courseUnsaved) {
      return
    }
    setLaunchError(null)
    void Promise.resolve(onPlayAgain()).catch((error: unknown) => {
      setLaunchError(launchFailure(error, 'Could not restart the match'))
    })
  }

  useEffect(() => {
    if (unsupported) {
      reportUnsupportedBrowser(unsupported)
      greSession.rejectUnsupportedBrowser()
      return
    }
    if (!autoStart || autoStartSent.current === launchKey || !initialConfig) {
      return
    }
    autoStartSent.current = launchKey
    setLeaveError(null)
    const controller = new AbortController()
    setLaunchError(null)
    void startGreGame(initialConfig, controller.signal).catch((error: unknown) => {
      if (isAbortError(error)) {
        return
      }
      setLaunchError(launchFailure(error, 'Could not start the match'))
    })
    return () => controller.abort()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoStart, initialConfig, launchKey])

  // Only the host binds commands. Replays and recovery states receive none.
  const commands = inputEnabled ? boardCommands(greStore, priority, board.prompt) : undefined

  function startConfiguredGame(): void {
    greSession.startBrowser({ seat1Deck, seat2Deck, gameType: 'constructed' })
  }

  const [reviewed, setReviewed] = useState<typeof board.outcome>(null)
  const [review, setReview] = useState<{
    journal: NonNullable<ReturnType<typeof greStore.browserReplaySnapshot>>
    initialTurn?: number
    historyEvent?: { id: number; stateId: number }
    events: ReturnType<typeof reviewEvents>
  }>()
  const canReview =
    interactive &&
    !privateTable &&
    initialConfig?.execution === 'browser' &&
    !initialConfig.privateMatch &&
    (board.connected || board.gameOver)
  const showStrip =
    canReview && board.turnNumber > 0 && (board.gameOver || !initialConfig?.puzzleText)
  const timelineScroll = useRef<{ last: number; top: number } | null>(null)
  const available = useRef('')
  const events = reviewEvents(statsId(initialConfig ?? {}), board.gameOver)
  useEffect(() => {
    if (canReview && available.current !== board.currentMatchId) {
      available.current = board.currentMatchId
      events.report('available')
    }
  }, [canReview, board.currentMatchId, events])
  async function previewTurn(turn: number) {
    const journal = greStore.browserReplaySnapshot()
    if (!journal) {
      return
    }
    const { reviewMoments } = await import('@engine/runtime/practice')
    const stops = await reviewMoments(journal)
    const target = timelineTurns(stops).find((t) => stops[t.start]?.turn === turn)
    return target ? turnPreview(stops, target.focus) : undefined
  }
  const showReview = (
    entry: 'timeline' | 'history' | 'menu' | 'result',
    initialTurn?: number,
    historyEvent?: { id: number; stateId: number },
  ) => {
    const session = reviewEvents(statsId(initialConfig ?? {}), board.gameOver, entry)
    session.report('open')
    const snapshot = greStore.browserReplaySnapshot()
    if (!snapshot || snapshot.matchId !== board.currentMatchId) {
      session.report('failed')
      return
    }
    setReviewed(board.outcome)
    setReview({ journal: structuredClone(snapshot), initialTurn, historyEvent, events: session })
  }
  if (canReview && review && review.journal.matchId === board.currentMatchId) {
    return (
      <Suspense fallback={<p>Opening review…</p>}>
        <GameReview
          {...review}
          timelineScroll={timelineScroll}
          onReportBug={reportBug}
          config={initialConfig}
          finished={board.gameOver}
          close={() => setReview(undefined)}
        />
      </Suspense>
    )
  }
  const Container = spectator ? 'div' : 'main'
  return (
    <Container
      className={cx(
        'public-theme rr-block',
        styles.grePage,
        embedded && styles.embedded,
        !showHeader && styles.headerless,
      )}
    >
      <section className={styles.tabletopShell} aria-label="Tabletop">
        {showHeader && (
          <header className={styles.topbar}>
            <div>
              {eyebrow && <p className={styles.eyebrow}>{eyebrow}</p>}
              <h1>{title}</h1>
            </div>
            {showHeaderActions && (
              <div className={styles.actions}>
                <button onClick={startConfiguredGame} disabled={board.connected}>
                  {startLabel}
                </button>
                {interactive && (
                  <button
                    className={styles.danger}
                    onClick={() => void greStore.concede()}
                    disabled={!board.connected || board.gameOver}
                  >
                    Concede
                  </button>
                )}
                <button
                  className={styles.ghost}
                  onClick={() => greStore.disconnect()}
                  disabled={!board.connected}
                >
                  Disconnect
                </button>
              </div>
            )}
          </header>
        )}

        {showDeckConfig && !board.connected && (
          <section className={styles.deckConfig} aria-label="Deck configuration">
            {puzzle && (
              <div className={styles.puzzleChip} data-puzzle={puzzle}>
                Puzzle: {puzzle}
              </div>
            )}
            <label>
              <span>Seat 1 deck</span>
              <textarea
                value={seat1Deck}
                onChange={(e) => setSeat1Deck(e.currentTarget.value)}
                disabled={board.connected || Boolean(puzzle)}
              />
            </label>
            <label>
              <span>Seat 2 deck</span>
              <textarea
                value={seat2Deck}
                onChange={(e) => setSeat2Deck(e.currentTarget.value)}
                disabled={board.connected || Boolean(puzzle)}
              />
            </label>
          </section>
        )}

        {leaveError && (
          <section className={styles.launchError} role="alert">
            <strong>Could not leave the match</strong>
            <p>{leaveError}</p>
            <button type="button" onClick={leaveGame}>
              Try Return again
            </button>
          </section>
        )}

        {browserPhase === 'lost' && (
          <section className={styles.launchError} role="alert">
            <strong>Local game ended</strong>
            <p>Refreshing or closing this tab ends a browser game.</p>
            <div>
              {onPlayAgain && (
                <button type="button" onClick={restartGame}>
                  Start again
                </button>
              )}
              {onBackToPlay && (
                <button type="button" onClick={leaveGame}>
                  Back to Play
                </button>
              )}
            </div>
          </section>
        )}

        {showEmptyPlaymat && privateTable && !privateTable.closed && <TableLoading />}
        {!onEmbedState &&
          showEmptyPlaymat &&
          !privateTable &&
          !unsupported &&
          browserPhase !== 'failed' &&
          !launchError &&
          !leaveError && (
            <GameLoading
              format={browserPhase === 'opening-puzzle' ? 'puzzle' : initialConfig?.gameType}
              recovering={browserPhase === 'recovering'}
              position={!!initialConfig?.challengeId && !!initialConfig.privateMatch}
              status={browserStatus}
              progress={waitingForBrowserState ? undefined : browserProgress}
              onCancel={onBackToPlay ? leaveGame : undefined}
            />
          )}

        {browserPhase === 'failed' && browserError && !launchError && (
          <BrowserStoppedPanel
            error={browserError}
            recoveryFailed={browserRecoveryFailed}
            courseUnsaved={courseUnsaved}
            onRecover={onRecoverBrowser ? () => void onRecoverBrowser() : undefined}
            onStartAgain={onPlayAgain ? restartGame : undefined}
            onChooseDeck={onBackToPlay ? leaveGame : undefined}
            onReport={reportBug}
          />
        )}

        {unsupported && (
          <section className={styles.launchError} role="alert">
            <strong>This browser can't run the game</strong>
            <p>
              {unsupported.message === UPDATE_BROWSER ? UPDATE_BROWSER_STEPS : unsupported.message}
            </p>
            {onBackToPlay && (
              <div>
                <button type="button" onClick={leaveGame}>
                  {backLabel ?? 'Back to Play'}
                </button>
              </div>
            )}
          </section>
        )}

        {launchError && (
          <section className={styles.launchError} role="alert">
            <strong>{launchFailureTitle(launchError)}</strong>
            <p>{launchError.message}</p>
            <div>
              {launchError.pageOutdated && onReloadPage ? (
                <button type="button" onClick={onReloadPage}>
                  Reload page
                </button>
              ) : (
                !launchError.deckRejected &&
                !launchError.positionRejected && (
                  <button type="button" onClick={restartGame}>
                    {launchError.downloadFailed ? 'Try again' : 'Retry in browser'}
                  </button>
                )
              )}
              {onBackToPlay && (
                <button type="button" onClick={leaveGame}>
                  Back to Play
                </button>
              )}
              <button type="button" aria-haspopup="dialog" onClick={reportBug}>
                Report a problem
              </button>
            </div>
          </section>
        )}

        {showRecoveryNotice && browserPhase === 'active' && (
          <section className={styles.launchError} role="status">
            <strong>Game recovered</strong>
            <p>
              {browserSteppedBack
                ? 'This browser couldn’t save your latest choices, so they are undone.'
                : 'Last choice undone.'}{' '}
              Review the board, then continue.
            </p>
            <button
              type="button"
              onClick={() => setAcknowledgedRecovery(initialConfig?.matchId ?? '')}
            >
              Continue game
            </button>
          </section>
        )}
        {showEmptyPlaymat && <EmptyPlaymat tableControls={privateTable?.controls} />}
        {!showEmptyPlaymat && (
          <Board
            showOptions={!onEmbedState}
            board={board}
            interactive={interactive}
            onZoom={liveMatchMarkers.setZoom}
            commands={commands}
            stops={priorityState.stops}
            defaultStops={priorityState.defaultStops}
            onResetStops={(scope) => void priority.resetStops(scope)}
            onStopPassing={
              sessionActive && priorityState.passing ? () => void priority.cancelYield() : undefined
            }
            fullControl={priorityState.fullControl}
            onFullControl={(enabled) => void priority.setFullControl(enabled)}
            onToggleStop={(key) => void priority.toggleStop(key)}
            onBackToPlay={onBackToPlay ? leaveGame : undefined}
            onPlayAgain={onPlayAgain ? restartGame : undefined}
            playAgainDisabled={courseUnsaved}
            context={
              !onEmbedState && initialConfig?.label && initialConfig.objective
                ? {
                    label: initialConfig.label,
                    objective: initialConfig.objective,
                    turns: initialConfig.turnLimit,
                    brief: puzzleBrief,
                  }
                : undefined
            }
            backLabel={
              backLabel ??
              (import.meta.env.MODE === 'board-review' && initialConfig?.returnPath === '/dev/board'
                ? 'Board review'
                : undefined) ??
              (initialConfig?.returnPath === '/challenges' ? 'Return to Challenges' : undefined)
            }
            playAgainLabel={
              playAgainLabel ?? (initialConfig?.gameType === 'puzzle' ? 'Restart' : undefined)
            }
            puzzleResult={puzzleResult}
            winHoldMs={board.outcome && reviewed === board.outcome ? 0 : winHoldMs}
            outcomeExtra={
              <>
                {hasCourseResult && (
                  <section role={courseError ? 'alert' : 'status'}>
                    {courseResult ? (
                      <p>
                        Course result saved: {courseResult.wins} wins · {courseResult.losses}{' '}
                        losses.
                      </p>
                    ) : courseOutcomeUnknown ? (
                      <p>
                        Course result is unavailable because the game outcome is unknown. No result
                        has been saved.
                      </p>
                    ) : courseError ? (
                      <>
                        <p>{courseError}</p>
                        <button type="button" onClick={() => setCourseRetry((n) => n + 1)}>
                          Retry saving result
                        </button>
                      </>
                    ) : (
                      <p>Saving course result…</p>
                    )}
                  </section>
                )}
                {canReview && board.turnNumber === 0 && (
                  <button
                    type="button"
                    className={styles.review}
                    onClick={() => showReview('result')}
                  >
                    Review game
                  </button>
                )}
                {outcomeExtra}
              </>
            }
            extraSettings={
              <>
                {canReview && (
                  <OptionRow
                    className={showStrip ? styles.compactOnly : undefined}
                    data-close-options
                    onClick={() => showReview('menu')}
                  >
                    Review game
                  </OptionRow>
                )}
                {SaveMoment && interactive && !privateTable && !initialConfig?.privateMatch && (
                  <Suspense fallback={null}>
                    <SaveMoment board={board} puzzle={initialConfig?.challengeId} />
                  </Suspense>
                )}
              </>
            }
            privateTable={privateTable}
            onReviewResult={canReview ? () => events.report('final-board') : undefined}
            onHistory={
              canReview
                ? (turn, id, stateId) => showReview('history', turn, { id, stateId })
                : undefined
            }
            timeline={
              showStrip && (
                <TurnStrip
                  key={board.currentMatchId}
                  last={board.turnNumber}
                  scroll={timelineScroll}
                  selected={board.turnNumber}
                  live={!board.gameOver}
                  onHelp={() => events.report('help')}
                  choose={(turn) => showReview('timeline', turn)}
                  preview={previewTurn}
                />
              )
            }
            onReportBug={reportBug}
            coach={
              canReview &&
              !initialConfig.puzzleText &&
              initialConfig.gameType !== 'puzzle' &&
              !board.gameOver && (
                <section
                  className={cx(guideStyles.practice, guideStyles.live)}
                  data-live-guide=""
                  aria-label="Forge advice"
                >
                  <ForgeHint
                    key={board.currentMatchId}
                    store={greStore}
                    board={board}
                    enabled={
                      inputEnabled &&
                      !priorityState.passing &&
                      greSession.snapshot().browserPhase === 'active'
                    }
                    ask={() => greSession.browserAdvice(board.viewerSeatId)}
                  />
                </section>
              )
            }
            visitor={!onEmbedState && interactive && <BoardFamiliar board={board} />}
          />
        )}
      </section>
    </Container>
  )
}
