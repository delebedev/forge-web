import { useEffect, useRef, useState } from 'react'
import { greSession } from '@engine/runtime/gre-session'
import { useGreSessionSnapshot } from '@engine/runtime/hooks'
import type { SavedResumeOffer } from '@engine/runtime/saved-resume-status'
import { useRouter } from '@shared/router'
import { Button } from '@shared/ui/Button'
import { loadStoredDeck } from '@engine/runtime/gre-launch'
import { STORAGE_KEY_GAME_PLAYER } from '@shared/home'
import { artCropUrl, scryfallUrl } from '@shared/cards/scryfall'
import { InstallSuggestion } from './InstallSuggestion'
import { savedGame } from './saved-game'
import styles from './ReloadNotice.module.css'

/**
 * Offers the browser match this browser saved when the player arrives anywhere but a match:
 * resume it, or let it go. Letting it go leaves the match, as Leave would.
 */
export function ResumeOffer() {
  const { path, route } = useRouter()
  const { browserPhase } = useGreSessionSnapshot()
  const [offer, setOffer] = useState<SavedResumeOffer | null>()
  const [read, setRead] = useState(0)
  const [readErrorDismissed, dismissReadError] = useState(false)
  const offered = useRef('')
  const idle = browserPhase === 'idle'

  useEffect(() => {
    if (!idle) {
      setOffer(undefined)
      return
    }
    let current = true
    void greSession.resumeOffer().then((next) => {
      if (!current) {
        return
      }
      setOffer(next)
      const match = next?.saved
      if (match && offered.current !== match.attemptId) {
        offered.current = match.attemptId
        greSession.offerShown(match)
      }
    })
    return () => {
      current = false
    }
  }, [idle, path, read])

  // Wait for the save check before using the same space for a lower-priority action.
  if (
    idle &&
    offer === null &&
    ['game', 'puzzles', 'limited', 'decks', 'challenges'].includes(route)
  ) {
    return <InstallSuggestion key={path} />
  }
  if (!offer || !idle) {
    return null
  }
  const { saved, status } = offer
  if (!saved) {
    if (readErrorDismissed) {
      return null
    }
    return (
      <div className={styles.notice} role="status">
        <p>Couldn’t read your saved game.</p>
        <Button size="compact" onClick={() => setRead((value) => value + 1)}>
          Try again
        </Button>
        <Button size="compact" variant="secondary" onClick={() => dismissReadError(true)}>
          Dismiss
        </Button>
      </div>
    )
  }
  const game = savedGame(saved.config, saved.turn, loadStoredDeck(STORAGE_KEY_GAME_PLAYER))
  return (
    <div className={styles.notice} role="dialog" aria-label="Game in progress">
      {game.commander && (
        <img
          className={styles.portrait}
          alt=""
          src={artCropUrl(scryfallUrl({ name: game.commander }))}
          onError={(event) => {
            event.currentTarget.hidden = true
          }}
        />
      )}
      <div className={styles.summary}>
        <span>{game.detail}</span>
        <strong>{game.title}</strong>
        {status !== 'ready' && (
          <p>
            {status === 'incompatible'
              ? 'This version can’t open your saved game.'
              : status === 'retry'
                ? 'Your game couldn’t resume. Your save is still here.'
                : 'Couldn’t check your saved game.'}
          </p>
        )}
      </div>
      {status !== 'incompatible' && (
        <Button
          size="compact"
          onClick={() => {
            if (status === 'check') {
              setRead((value) => value + 1)
              return
            }
            setOffer(undefined)
            void greSession.resumeSaved(saved, 'offer')
          }}
        >
          {status === 'ready' ? 'Resume' : 'Try again'}
        </Button>
      )}
      <Button
        size="compact"
        variant="secondary"
        onClick={() => {
          setOffer(undefined)
          void greSession.declineSaved(saved)
        }}
      >
        Let it go
      </Button>
    </div>
  )
}
