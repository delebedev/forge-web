import { useEffect, useRef, useState } from 'react'
import styles from './TurnBanner.module.css'

/** Long enough to read at a glance, short enough to be gone before the first decision is weighed. */
export const TURN_BANNER_MS = 1500

/**
 * Announces a new turn across the middle of the table, whose it is in large type. It shows only
 * when the turn number goes up while the board is watched, never on first paint or a resync to the
 * same turn, and it never takes the pointer.
 */
export function TurnBanner({ turnNumber, yours }: { turnNumber: number; yours: boolean }) {
  const previous = useRef<number | null>(null)
  const [shown, setShown] = useState<{ turn: number; yours: boolean } | null>(null)

  useEffect(() => {
    const before = previous.current
    previous.current = turnNumber
    if (before != null && turnNumber > before && turnNumber > 0) {
      setShown({ turn: turnNumber, yours })
    }
  }, [turnNumber, yours])

  useEffect(() => {
    if (!shown) {
      return
    }
    const timer = setTimeout(() => setShown(null), TURN_BANNER_MS)
    return () => clearTimeout(timer)
  }, [shown])

  if (!shown) {
    return null
  }
  return (
    <div className={styles.banner} data-yours={shown.yours} role="status">
      <strong>{shown.yours ? 'Your turn' : 'Opponent’s turn'}</strong>
      <span>Turn {shown.turn}</span>
    </div>
  )
}
