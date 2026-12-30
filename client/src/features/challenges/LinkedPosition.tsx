import { useEffect, useState } from 'react'
import { greSession } from '@engine/runtime/gre-session'
import { useBoardSnapshot, useGreSessionSnapshot } from '@engine/runtime/hooks'
import { GrePlay, type EmbedState } from '@features/match/GrePlay'
import { browserChallenge } from './browser-challenges'
import { positionConfig } from './position-link'
import resultStyles from './PuzzleResult.module.css'
import styles from './BrowserChallenge.module.css'

// Let an article play a catalogue puzzle without taking over a saved game or daily progress.
async function opening(hash: string) {
  if (!hash.startsWith('#puzzle/')) {
    return positionConfig(hash)
  }
  const puzzle = browserChallenge(hash.slice('#puzzle/'.length))
  if (!puzzle) {
    throw new Error('Unknown puzzle')
  }
  const response = await fetch(`/challenges/${puzzle.id}.pzl`)
  if (!response.ok) {
    throw new Error('Puzzle unavailable')
  }
  return {
    gameType: 'puzzle' as const,
    privateMatch: true,
    challengeId: puzzle.id,
    label: puzzle.name,
    objective: puzzle.mission,
    turnLimit: puzzle.turns,
    puzzleText: await response.text(),
  }
}

function notifyHost(state: EmbedState) {
  window.parent.postMessage({ type: 'puzzle-state', ...state }, location.origin)
}

function backToArticle() {
  window.parent.postMessage('close-puzzle', location.origin)
}

function retry() {
  return greSession.playAgain()
}

export default function LinkedPosition({ hash }: { hash: string }) {
  const embedded = window.parent !== window && hash.startsWith('#puzzle/')
  const session = useGreSessionSnapshot()
  const { outcome } = useBoardSnapshot()
  const won = outcome?.viewerResult === 'win'
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    if (!embedded) {
      return
    }
    function restart(event: MessageEvent) {
      if (
        event.origin === location.origin &&
        event.source === window.parent &&
        event.data === 'restart-puzzle'
      ) {
        if (failed) {
          location.reload()
        } else {
          void retry()
        }
      }
    }
    window.addEventListener('message', restart)
    return () => window.removeEventListener('message', restart)
  }, [embedded, failed])

  useEffect(() => {
    let current = true
    document.body.classList.add('match-route')
    void opening(hash)
      .then((config) => {
        if (current) {
          greSession.startBrowser(config, false)
        }
      })
      .catch(() => {
        if (current) {
          setFailed(true)
          if (embedded) {
            notifyHost({ phase: 'error' })
          }
        }
      })
    return () => {
      current = false
      document.body.classList.remove('match-route')
      greSession.clear()
    }
  }, [hash, embedded])

  if (failed || !session.config) {
    return (
      <main className={`public-theme ${styles.loading}`}>
        {failed ? (
          <div role="alert">
            <h1>This position couldn’t be opened</h1>
            {embedded ? (
              <>
                <button type="button" className="public-primary" onClick={() => location.reload()}>
                  Try again
                </button>
                <button type="button" className="public-secondary" onClick={backToArticle}>
                  Back to article
                </button>
              </>
            ) : (
              <>
                <p>Ask for a fresh link and try again.</p>
                <a className="public-primary" href="/">
                  Home
                </a>
              </>
            )}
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
        onEmbedState={embedded ? notifyHost : undefined}
        initialConfig={session.config}
        autoStart={session.browserPhase !== 'lost'}
        launchKey={session.launchKey}
        showDeckConfig={false}
        showHeader={false}
        showHeaderActions={false}
        browserPhase={session.browserPhase}
        browserStatus={session.browserStatus}
        browserProgress={session.browserProgress}
        browserError={session.browserError}
        onMatchStarted={(id) => greSession.recordMatchId(id)}
        onBackToPlay={embedded ? backToArticle : () => location.assign('/')}
        winHoldMs={embedded ? 1200 : undefined}
        puzzleResult={
          embedded && outcome
            ? {
                detail: '',
                content: (
                  <div className={resultStyles.result}>
                    <h2 id="match-outcome">{won ? 'Solved' : 'Not solved yet'}</h2>
                    <button
                      type="button"
                      className={resultStyles.primary}
                      autoFocus
                      onClick={won ? backToArticle : retry}
                    >
                      {won ? 'Back to article' : 'Retry'}
                    </button>
                  </div>
                ),
              }
            : undefined
        }
        backLabel={embedded ? 'Back to article' : 'Home'}
        onPlayAgain={embedded ? retry : () => location.reload()}
        playAgainLabel="Reset position"
        onReloadPage={() => location.reload()}
      />
    </div>
  )
}
