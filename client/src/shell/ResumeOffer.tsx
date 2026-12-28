import { useEffect, useRef, useState } from 'react'
import { greSession } from '@engine/runtime/gre-session'
import { useGreSessionSnapshot } from '@engine/runtime/hooks'
import type { SavedResumeOffer } from '@engine/runtime/saved-resume-status'
import { useRouter } from '@shared/router'
import { Button } from '@shared/ui/Button'
import styles from './ReloadNotice.module.css'

/**
 * Offers the browser match this browser saved when the player arrives anywhere but a match:
 * resume it, or let it go. Letting it go leaves the match, as Leave would.
 */
export function ResumeOffer() {
  const { path } = useRouter()
  const { browserPhase } = useGreSessionSnapshot()
  const [offer, setOffer] = useState<SavedResumeOffer | null>(null)
  const [read, setRead] = useState(0)
  const [readErrorDismissed, dismissReadError] = useState(false)
  const offered = useRef('')
  const idle = browserPhase === 'idle'

  useEffect(() => {
    if (!idle) {
      setOffer(null)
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
  const what = saved.config.challengeId
    ? `Your puzzle${saved.config.label ? `, ${saved.config.label},` : ''} is still in progress.`
    : saved.turn > 0
      ? `Your game is still in progress, on turn ${saved.turn}.`
      : 'Your game is still in progress.'
  return (
    <div className={styles.notice} role="dialog" aria-label="Game in progress">
      <p>
        {status === 'incompatible'
          ? 'This version can’t open your saved game.'
          : status === 'retry'
            ? 'Your game couldn’t resume. Your save is still here.'
            : status === 'check'
              ? 'Couldn’t check your saved game.'
              : what}
      </p>
      {status !== 'incompatible' && (
        <Button
          size="compact"
          onClick={() => {
            if (status === 'check') {
              setRead((value) => value + 1)
              return
            }
            setOffer(null)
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
          setOffer(null)
          void greSession.declineSaved(saved)
        }}
      >
        Let it go
      </Button>
    </div>
  )
}
