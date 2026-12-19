import { useEffect, useRef, useState } from 'react'
import { greSession } from '@engine/runtime/gre-session'
import { useGreSessionSnapshot } from '@engine/runtime/hooks'
import type { SavedMatch } from '@engine/runtime/saved-match'
import { trackGameResume } from '@shared/observability/analytics'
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
  const [saved, setSaved] = useState<SavedMatch | null>(null)
  const offered = useRef('')
  const idle = browserPhase === 'idle'

  useEffect(() => {
    if (!idle) {
      setSaved(null)
      return
    }
    let current = true
    void greSession.resumableMatch().then((match) => {
      if (!current) {
        return
      }
      setSaved(match)
      if (match && offered.current !== match.attemptId) {
        offered.current = match.attemptId
        trackGameResume(
          'offered',
          {
            execution: 'browser',
            attemptId: match.attemptId,
            matchId: match.config.matchId,
            gameType: match.config.gameType ?? 'constructed',
          },
          { via: 'offer', turn: match.turn, ageMs: Date.now() - match.savedAt },
        )
      }
    })
    return () => {
      current = false
    }
  }, [idle, path])

  if (!saved || !idle) {
    return null
  }
  const what = saved.config.challengeId
    ? `Your puzzle${saved.config.label ? `, ${saved.config.label},` : ''} is still in progress.`
    : saved.turn > 0
      ? `Your game is still in progress, on turn ${saved.turn}.`
      : 'Your game is still in progress.'
  return (
    <div className={styles.notice} role="dialog" aria-label="Game in progress">
      <p>{what}</p>
      <Button
        size="compact"
        onClick={() => {
          setSaved(null)
          void greSession.resumeSaved(saved, 'offer')
        }}
      >
        Resume
      </Button>
      <Button
        size="compact"
        variant="secondary"
        onClick={() => {
          setSaved(null)
          void greSession.declineSaved(saved)
        }}
      >
        Let it go
      </Button>
    </div>
  )
}
