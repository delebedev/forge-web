import { useEffect, useLayoutEffect, useRef, useState } from 'react'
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
import {
  browserChallenge,
  browserChallengePath,
  dailyBrowserChallengeId,
  dailyBrowserChallengePath,
  nextBrowserChallenge,
} from './browser-challenges'
import { markDailyPuzzleComplete } from './daily-progress'
import {
  nextUnsolvedPuzzle,
  puzzleProgress,
  recordPuzzleSolved,
  recordPuzzleStart,
} from './puzzle-progress'
import { PuzzleActions, puzzleProgressLine, type PuzzleSolve } from './PuzzleResult'
import styles from './BrowserChallenge.module.css'

/** Long enough to read the last damage and the life total land; a tap shows the result sooner. */
const WIN_HOLD_MS = 1200

const puzzleTexts = new Map<string, Promise<string>>()

/** A bundled puzzle's text, fetched once per page so the next puzzle can be fetched while this one ends. */
function loadPuzzleText(id: string): Promise<string> {
  let text = puzzleTexts.get(id)
  if (!text) {
    text = fetch(`/challenges/${id}.pzl`).then(async (response) => {
      if (!response.ok) {
        throw new Error('The challenge could not be loaded.')
      }
      return response.text()
    })
    text.catch(() => puzzleTexts.delete(id))
    puzzleTexts.set(id, text)
  }
  return text
}

/** Where a puzzle's way out leads: its back button and the result link. */
const HOME = '/puzzles'

export function BrowserChallenge({ challengeId }: { challengeId: string }) {
  const { playmat } = useBoardView()
  const session = useGreSessionSnapshot()
  const board = useBoardSnapshot()
  const { navigate } = useRouter()
  const [position, setPosition] = useState<ReturnType<typeof browserChallenge> | null>(null)
  const [failure, setFailure] = useState('')
  const [loadAttempt, setLoadAttempt] = useState(0)
  const puzzleAttempt = useRef<string>(undefined)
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
        // The next bundled challenge after the one just played, or today's.
        const previous = greSession.config?.challengeId
        navigate(
          previous && browserChallenge(previous)
            ? browserChallengePath(nextBrowserChallenge(previous).id)
            : dailyBrowserChallengePath(),
        )
        return
      }

      const fixed = browserChallenge(challengeId)
      if (!fixed) {
        throw new Error('This puzzle is no longer available.')
      }
      if (resumeEntry && greSession.config?.challengeId !== fixed.id) {
        navigate('/play/game', true)
        return
      }
      if (stoppedId === challengeId) {
        setPosition(fixed)
        setFailure(notice ?? '')
        return
      }
      const text = await loadPuzzleText(challengeId)
      if (!text.trim()) {
        throw new Error('The challenge is empty.')
      }
      if (controller.signal.aborted) {
        return
      }
      setPosition(fixed)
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
            returnPath: browserChallengePath('random'),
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

  const bundled = Boolean(browserChallenge(challengeId))
  const [solve, setSolve] = useState<{ outcome: unknown; value: PuzzleSolve } | null>(null)
  const next = bundled ? nextUnsolvedPuzzle(challengeId, puzzleProgress()) : null

  /** The next puzzle this device has not solved; from an id that is not bundled, the random route. */
  function nextChallenge(): void {
    setStoppedId(null)
    navigate(browserChallengePath(next?.id ?? 'random'))
  }

  const gameOutcome = session.config?.challengeId === challengeId ? board.outcome : null
  const outcome = gameOutcome?.viewerResult
  const isDailyChallenge = challengeId === dailyBrowserChallengeId()
  useEffect(() => {
    if (!gameOutcome || outcome !== 'win') {
      return
    }
    const solved = bundled ? recordPuzzleSolved(challengeId) : { firstSolve: false, tries: 0 }
    const streak = isDailyChallenge ? markDailyPuzzleComplete() : undefined
    setSolve({ outcome: gameOutcome, value: { ...solved, streak } })
  }, [bundled, challengeId, gameOutcome, isDailyChallenge, outcome])
  useEffect(() => {
    // Fetch the next puzzle while this one's end plays, so Next starts the engine at once.
    if (gameOutcome && next) {
      void loadPuzzleText(next.id).catch(() => undefined)
    }
  }, [gameOutcome, next])

  // A miss leaves the objective visible on the board.
  const detail = outcome === 'win' ? (position?.solution ?? '') : ''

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
        <h1>{position?.name ?? 'Finding a challenge'}</h1>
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
            position ? { description: position.objective, expanded: position.showBrief } : undefined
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
            gameOutcome && next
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
