import { useEffect, useRef, useState } from 'react'
import { useRouter } from '@shared/router'
import { useBoardSnapshot, useGreSessionSnapshot } from '@engine/runtime/hooks'
import { greSession } from '@engine/runtime/gre-session'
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
import { PuzzleResult, type PuzzleSolve } from './PuzzleResult'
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

export function BrowserChallenge({ challengeId }: { challengeId: string }) {
  const session = useGreSessionSnapshot()
  const board = useBoardSnapshot()
  const { navigate } = useRouter()
  const [position, setPosition] = useState<ReturnType<typeof browserChallenge> | null>(null)
  const [failure, setFailure] = useState('')
  const [loadAttempt, setLoadAttempt] = useState(0)
  useEffect(() => {
    document.body.classList.add('match-route')
    return () => {
      document.body.classList.remove('match-route')
      greSession.clear()
    }
  }, [])

  useEffect(() => {
    const controller = new AbortController()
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
      const text = await loadPuzzleText(challengeId)
      if (!text.trim()) {
        throw new Error('The challenge is empty.')
      }
      if (controller.signal.aborted) {
        return
      }
      setPosition(fixed)
      recordPuzzleStart(fixed.id)
      telemetry.track('challenge_opened', challengeId)
      greSession.startBrowser(
        {
          gameType: 'puzzle',
          challengeId: fixed.id,
          puzzleText: text,
          label: fixed.name,
          objective: fixed.objective,
          turnLimit: fixed.turns,
          returnPath: browserChallengePath('random'),
        },
        false,
      )
    }

    void openPosition().catch((cause: unknown) => {
      if (!controller.signal.aborted) {
        setFailure(cause instanceof Error ? cause.message : 'The challenge could not be loaded.')
      }
    })
    return () => controller.abort()
  }, [challengeId, loadAttempt, navigate])

  const bundled = Boolean(browserChallenge(challengeId))
  const [solve, setSolve] = useState<{ outcome: unknown; value: PuzzleSolve } | null>(null)
  const next = bundled ? nextUnsolvedPuzzle(challengeId, puzzleProgress()) : null

  /** The next puzzle this device has not solved; from an id that is not bundled, the random route. */
  function nextChallenge(): void {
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

  // The opponent's life when this game began, to say how a lethal line got there.
  const startLife = useRef({ launch: -1, life: 0 })
  const opponentLife = board.opponent?.lifeTotal
  useEffect(() => {
    if (
      !gameOutcome &&
      board.gameStateId > 0 &&
      opponentLife !== undefined &&
      startLife.current.launch !== session.launchKey
    ) {
      startLife.current = { launch: session.launchKey, life: opponentLife }
    }
  }, [board.gameStateId, gameOutcome, opponentLife, session.launchKey])

  function howItEnded(): string {
    const objective = position?.objective ?? ''
    if (outcome !== 'win') {
      return objective
    }
    const opponent = board.opponent
    if (opponent && opponent.lifeTotal <= 0) {
      const from = startLife.current.life
      return from > opponent.lifeTotal
        ? `The opponent went from ${from} life to ${opponent.lifeTotal}.`
        : 'The opponent ran out of life.'
    }
    if (opponent && opponent.libraryCount === 0) {
      return 'The opponent had to draw from an empty library.'
    }
    return objective
  }

  function retry() {
    recordPuzzleStart(challengeId)
    telemetry.track('challenge_restart', challengeId)
    return greSession.playAgain()
  }

  if (failure || !position || session.config?.challengeId !== challengeId) {
    return (
      <main className={`public-theme ${styles.loading}`}>
        <h1>{position?.name ?? 'Finding a challenge'}</h1>
        {failure ? (
          <div role="alert">
            <p>{failure}</p>
            <Button onClick={() => setLoadAttempt((value) => value + 1)}>Try again</Button>
            <Button variant="secondary" onClick={nextChallenge}>
              Another challenge
            </Button>
          </div>
        ) : (
          <p role="status">Preparing the position…</p>
        )}
      </main>
    )
  }

  return (
    <div className={styles.matchRoom}>
      <GrePlay
        initialConfig={session.config}
        autoStart={session.browserPhase !== 'lost'}
        launchKey={session.launchKey}
        showDeckConfig={false}
        showHeader={false}
        showHeaderActions={false}
        browserPhase={session.browserPhase}
        browserStatus={session.browserStatus}
        browserError={session.browserError}
        onMatchStarted={(id) => greSession.recordMatchId(id)}
        onBackToPlay={nextChallenge}
        backLabel="Another challenge"
        onPlayAgain={retry}
        fullGameHref="/play/game"
        winHoldMs={WIN_HOLD_MS}
        outcomeContent={
          gameOutcome &&
          next && (
            <PuzzleResult
              challengeId={challengeId}
              solved={outcome === 'win'}
              how={howItEnded()}
              solve={solve?.outcome === gameOutcome ? solve.value : null}
              daily={isDailyChallenge}
              progress={puzzleProgress()}
              next={next}
              onNext={nextChallenge}
              onRetry={() => void retry()}
            />
          )
        }
      />
    </div>
  )
}
