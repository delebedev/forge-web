import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { SITE_NAME } from '@app/seo'
import { useRouter } from '@shared/router'
import {
  useBoardSnapshot,
  useGreSessionSnapshot,
  usePreviousGameNotice,
} from '@engine/runtime/hooks'
import { greSession } from '@engine/runtime/gre-session'
import { startAfterSaveCheck } from '@engine/runtime/browser-start-gate'
import { useBoardView } from '@features/match/board/BoardSettings'
import { GrePlay } from '@features/match/GrePlay'
import { Button } from '@shared/ui/Button'
import { telemetry } from '@shared/observability/telemetry'
import { puzzlePath } from './puzzle-path'
import { markDailyPuzzleComplete } from './daily-progress'
import { catalogDayAt, loadPuzzleCatalog, usePuzzleCatalog } from './puzzle-catalog'
import { loadPuzzlePosition, savedPuzzlePosition, type PuzzlePosition } from './puzzle-position'
import { nextUnsolvedPuzzle, recordPuzzleSolved, recordPuzzleStart } from './puzzle-progress'
import { PuzzleActions, puzzleProgressLine, type PuzzleSolve } from './PuzzleResult'
import styles from './BrowserChallenge.module.css'

/** Long enough to read the last damage and the life total land; a tap shows the result sooner. */
const WIN_HOLD_MS = 1200

/** Where a puzzle's way out leads: its back button and the result link. */
const HOME = '/puzzles'

export function BrowserChallenge({ challengeId }: { challengeId: string }) {
  const { playmat } = useBoardView()
  const session = useGreSessionSnapshot()
  const board = useBoardSnapshot()
  const { navigate } = useRouter()
  const {
    catalog,
    failed: catalogFailed,
    retry: retryCatalog,
  } = usePuzzleCatalog(challengeId !== 'random')
  const [position, setPosition] = useState<PuzzlePosition | null>(null)
  const [failure, setFailure] = useState('')
  const [loadAttempt, setLoadAttempt] = useState(0)
  const puzzleAttempt = useRef<string>(undefined)
  const catalogRetriedFor = useRef<unknown>(undefined)
  // A puzzle starts itself, so one whose start keeps dying with its page waits for the player.
  const notice = usePreviousGameNotice()
  const [stoppedId, setStoppedId] = useState(notice ? challengeId : null)
  useEffect(() => {
    if (session.config?.challengeId === challengeId) {
      puzzleAttempt.current = session.config?.attemptId
    }
    if (session.browserPhase === 'active' && session.config?.challengeId === challengeId) {
      const { resumePuzzle, ...entry } = history.state ?? {}
      if (resumePuzzle) {
        history.replaceState(entry, '')
      }
    }
  }, [challengeId, session.browserPhase, session.config?.challengeId, session.config?.attemptId])
  useLayoutEffect(() => {
    // Safari clips fixed layers at its toolbars. Leave real page content on
    // both sides of the viewport while the board stays exactly one screen.
    const body = document.body
    body.classList.add('puzzle-page')
    const align = () => {
      const edge = parseFloat(getComputedStyle(body).paddingTop)
      if (window.scrollY !== edge) {
        window.scrollTo(0, edge)
      }
    }
    align()
    window.addEventListener('resize', align)
    window.addEventListener('pageshow', align)
    return () => {
      window.removeEventListener('resize', align)
      window.removeEventListener('pageshow', align)
      body.classList.remove('puzzle-page')
      window.scrollTo(0, 0)
    }
  }, [])

  useEffect(() => {
    document.body.classList.add('match-route')
    return () => {
      document.body.classList.remove('match-route')
      if (puzzleAttempt.current && greSession.config?.attemptId === puzzleAttempt.current) {
        greSession.clear()
      }
    }
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    const resumeEntry = history.state?.resumePuzzle === true
    setFailure('')
    setPosition(null)
    async function openPosition(): Promise<void> {
      if (challengeId === 'random') {
        // Next may need to find the catalog again after an outage.
        const previous = greSession.config?.challengeId
        const { dailyId, puzzles } = await loadPuzzleCatalog(controller.signal)
        if (!controller.signal.aborted) {
          const next =
            previous && puzzles.some(({ id }) => id === previous)
              ? nextUnsolvedPuzzle(puzzles, previous).id
              : dailyId
          navigate(puzzlePath(next))
        }
        return
      }

      const active = greSession.config
      if (resumeEntry && active?.challengeId !== challengeId) {
        navigate('/play/game', true)
        return
      }
      if (stoppedId === challengeId) {
        setFailure(notice ?? '')
        return
      }
      const opening =
        active?.challengeId === challengeId && active.puzzleText
          ? savedPuzzlePosition(challengeId, active.puzzleText)
          : await loadPuzzlePosition(challengeId)
      if (controller.signal.aborted) {
        return
      }
      setPosition(opening)
      const { puzzle: fixed, text } = opening
      const session = greSession.snapshot()
      if (session.config?.challengeId === fixed.id) {
        // A reloaded or resumed puzzle is coming back; starting it again would replace it.
        return
      }
      await startAfterSaveCheck(() => {
        recordPuzzleStart(fixed.id)
        telemetry.track('challenge_opened', challengeId)
        greSession.startBrowser(
          {
            gameType: 'puzzle',
            challengeId: fixed.id,
            puzzleText: text,
            label: fixed.name,
            objective: fixed.mission,
            turnLimit: fixed.turns,
            returnPath: puzzlePath('random'),
          },
          false,
        )
      }, controller.signal)
    }

    void openPosition().catch((cause: unknown) => {
      if (!controller.signal.aborted) {
        setFailure(cause instanceof Error ? cause.message : 'The challenge could not be loaded.')
      }
    })
    return () => controller.abort()
  }, [challengeId, loadAttempt, navigate, notice, stoppedId])

  useEffect(() => {
    if (position?.puzzle.id === challengeId) {
      document.title = `${position.puzzle.name} | ${SITE_NAME}`
    }
  }, [challengeId, position])

  const [solve, setSolve] = useState<{
    outcome: unknown
    finishedAt: number
    value: PuzzleSolve
  } | null>(null)
  const next = catalog?.puzzles.some(({ id }) => id === challengeId)
    ? nextUnsolvedPuzzle(catalog.puzzles, challengeId)
    : null

  function nextChallenge(): void {
    setStoppedId(null)
    navigate(challengeId === 'random' ? HOME : puzzlePath(next?.id ?? 'random'))
  }

  const gameOutcome = session.config?.challengeId === challengeId ? board.outcome : null
  const outcome = gameOutcome?.viewerResult
  const isDailyChallenge =
    catalog?.dailyId === challengeId &&
    catalog.date ===
      catalogDayAt(catalog, solve?.outcome === gameOutcome ? solve?.finishedAt : undefined)
  useEffect(() => {
    if (!position || !gameOutcome || outcome !== 'win') {
      return
    }
    if (!catalog && catalogFailed && catalogRetriedFor.current !== gameOutcome) {
      catalogRetriedFor.current = gameOutcome
      retryCatalog()
    }
    if (solve?.outcome !== gameOutcome) {
      setSolve({
        outcome: gameOutcome,
        finishedAt: performance.now(),
        value: recordPuzzleSolved(challengeId),
      })
    } else if (catalog && isDailyChallenge && solve.value.streak === undefined) {
      const streak = markDailyPuzzleComplete(new Date(`${catalog.date}T00:00:00Z`))
      setSolve({ ...solve, value: { ...solve.value, streak } })
    }
  }, [
    catalog,
    catalogFailed,
    challengeId,
    gameOutcome,
    isDailyChallenge,
    outcome,
    position,
    retryCatalog,
    solve,
  ])
  useEffect(() => {
    // Fetch the next puzzle while this one's end plays, so Next starts the engine at once.
    if (gameOutcome && next) {
      void loadPuzzlePosition(next.id).catch(() => undefined)
    }
  }, [gameOutcome, next])

  // A miss leaves the objective visible on the board.
  const detail = outcome === 'win' ? (position?.puzzle.solution ?? '') : ''

  function retry() {
    return startAfterSaveCheck(() => {
      recordPuzzleStart(challengeId)
      telemetry.track('challenge_restart', challengeId)
      return greSession.playAgain()
    })
  }

  if (failure) {
    return (
      <main className={`public-theme ${styles.loading}`}>
        <h1>{position?.puzzle.name ?? 'Finding a challenge'}</h1>
        <div role="alert">
          <p>{failure}</p>
          <Button
            onClick={() => {
              setStoppedId(null)
              setLoadAttempt((value) => value + 1)
            }}
          >
            Try again
          </Button>
          <Button variant="secondary" onClick={nextChallenge}>
            Another challenge
          </Button>
        </div>
      </main>
    )
  }

  // Keep the same loading surface while the puzzle file gives way to engine startup.
  const opening = !position || session.config?.challengeId !== challengeId
  return (
    <>
      <div className={styles.backdrop} aria-hidden="true" data-playmat={playmat} />
      <div className={styles.matchRoom}>
        <GrePlay
          initialConfig={opening ? null : session.config}
          autoStart={!opening && session.browserPhase !== 'lost'}
          launchKey={session.launchKey}
          puzzleBrief={
            position
              ? { description: position.puzzle.objective, expanded: position.puzzle.showBrief }
              : undefined
          }
          showDeckConfig={false}
          showHeader={false}
          showHeaderActions={false}
          browserPhase={opening ? 'opening-puzzle' : session.browserPhase}
          browserStatus={opening ? '' : session.browserStatus}
          browserProgress={opening ? undefined : session.browserProgress}
          browserError={session.browserError}
          browserRecovered={session.browserRecovered}
          browserSteppedBack={session.browserSteppedBack}
          browserRecoveryFailed={session.browserRecoveryFailed}
          onRecoverBrowser={
            session.browserRecoveryAvailable ? () => greSession.recoverBrowser() : undefined
          }
          onReloadPage={() => greSession.reloadOutdatedPage()}
          onMatchStarted={(id) => greSession.recordMatchId(id)}
          onBackToPlay={() =>
            session.browserPhase === 'recovering' || session.browserPhase === 'failed'
              ? greSession.leave()
              : navigate(HOME)
          }
          backLabel="Puzzles"
          onPlayAgain={retry}
          playAgainLabel="Retry"
          winHoldMs={WIN_HOLD_MS}
          puzzleResult={
            gameOutcome
              ? {
                  detail,
                  label: isDailyChallenge ? 'Daily puzzle' : 'Puzzle',
                  progress: puzzleProgressLine(solve?.outcome === gameOutcome ? solve.value : null),
                  actions: (
                    <PuzzleActions
                      solved={outcome === 'win'}
                      next={next}
                      onNext={nextChallenge}
                      onRetry={() => void retry()}
                      home={HOME}
                      onNavigate={navigate}
                    />
                  ),
                }
              : undefined
          }
        />
      </div>
    </>
  )
}
