import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { greSession } from '@engine/runtime/gre-session'
import {
  cancelBrowserStart,
  checkSavedGame,
  letSavedGameGo,
  pendingStartOffer,
} from '@engine/runtime/browser-start-gate'
import { useGreSessionSnapshot } from '@engine/runtime/hooks'
import type { SavedResumeOffer } from '@engine/runtime/saved-resume-status'
import { useRouter } from '@shared/router'
import { Button } from '@shared/ui/Button'
import { decksStore } from '@features/decks/decks-store'
import { loadStoredDeck } from '@engine/runtime/gre-launch'
import { STORAGE_KEY_GAME_PLAYER } from '@shared/home'
import { artCropUrl, scryfallUrl } from '@shared/cards/scryfall'
import { savedGame } from './saved-game'
import styles from '@shared/ui/BottomNotice.module.css'

/**
 * Offers the browser match this browser saved when the player arrives anywhere but a match:
 * resume it, or let it go. Letting it go leaves the match, as Leave would.
 */
export function ResumeOffer({
  fallback,
  onDemand = false,
}: {
  fallback?: ReactNode
  onDemand?: boolean
}) {
  const { path } = useRouter()
  const { browserPhase } = useGreSessionSnapshot()
  const [discovered, setOffer] = useState<SavedResumeOffer | null>()
  const requested = useSyncExternalStore(
    pendingStartOffer.subscribe,
    pendingStartOffer.snapshot,
    pendingStartOffer.snapshot,
  )
  const [read, setRead] = useState(0)
  const [readErrorDismissed, dismissReadError] = useState(false)
  const offered = useRef('')
  const idle = !onDemand && browserPhase === 'idle'
  const offer = requested ?? (idle ? discovered : undefined)

  useEffect(() => {
    if (!idle) {
      setOffer(undefined)
      return
    }
    let current = true
    void checkSavedGame().then((next) => {
      if (current) {
        setOffer(next)
      }
    })
    return () => {
      current = false
    }
  }, [idle, path, read])
  useEffect(() => {
    const match = offer?.saved
    if (match && offered.current !== match.attemptId) {
      offered.current = match.attemptId
      greSession.offerShown(match)
    }
  }, [offer])

  // Wait for the save check before using the same space for a lower-priority action.
  if (idle && offer === null) {
    return fallback ?? null
  }
  if (!offer) {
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
  const picked = loadStoredDeck(STORAGE_KEY_GAME_PLAYER)
  const { deckId } = saved.config
  const game = savedGame(
    // The picked deck may have moved to the account while the game was saved.
    { ...saved.config, ...(deckId && { deckId: decksStore.currentId(deckId) }) },
    saved.turn,
    picked && decksStore.current(picked),
  )
  return (
    <div className={styles.notice} role="dialog" aria-label="Game in progress">
      {game.commander && (
        <img
          className={styles.portrait}
          alt=""
          src={artCropUrl(scryfallUrl({ name: game.commander, printing: game.printing }))}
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
              if (requested) {
                setOffer(undefined)
                pendingStartOffer.recheck()
              } else {
                setRead((value) => value + 1)
              }
              return
            }
            cancelBrowserStart()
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
          letSavedGameGo(saved)
        }}
      >
        Let it go
      </Button>
    </div>
  )
}
