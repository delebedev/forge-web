import { useEffect, useState } from 'react'
import { greSession } from '@engine/runtime/gre-session'
import { useGreSessionSnapshot } from '@engine/runtime/hooks'
import { GrePlay } from '@features/match/GrePlay'
import { positionConfig } from './position-link'
import styles from './BrowserChallenge.module.css'

export default function LinkedPosition({ hash }: { hash: string }) {
  const session = useGreSessionSnapshot()
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let current = true
    document.body.classList.add('match-route')
    void positionConfig(hash)
      .then((config) => {
        if (current) {
          greSession.startBrowser(config, false)
        }
      })
      .catch(() => {
        if (current) {
          setFailed(true)
        }
      })
    return () => {
      current = false
      document.body.classList.remove('match-route')
      greSession.clear()
    }
  }, [hash])

  if (failed || !session.config) {
    return (
      <main className={`public-theme ${styles.loading}`}>
        {failed ? (
          <div role="alert">
            <h1>This position couldn’t be opened</h1>
            <p>Ask for a fresh link and try again.</p>
            <a className="public-primary" href="/">
              Home
            </a>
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
        onBackToPlay={() => location.assign('/')}
        backLabel="Home"
        onPlayAgain={() => location.reload()}
        playAgainLabel="Reset position"
        onReloadPage={() => location.reload()}
      />
    </div>
  )
}
