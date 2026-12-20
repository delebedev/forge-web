import { useEffect, useRef, useState } from 'react'
import styles from './TurnBanner.module.css'

/** Long enough to read at a glance, short enough to be gone before the first decision is weighed. */
export const TURN_BANNER_MS = 1500

export type TurnAnnouncement = { turn: number; yours: boolean }

/**
 * The turn to announce when the board goes from `before` to `turnNumber`: only a turn number that
 * goes up from one already seen. First paint (`before` null) and a resync to the same turn announce
 * nothing.
 */
export function turnAnnouncement(
  before: number | null,
  turnNumber: number,
  yours: boolean,
): TurnAnnouncement | null {
  return before != null && turnNumber > before ? { turn: turnNumber, yours } : null
}

/**
 * Announces a new turn across the middle of the table, whose it is in large type. It shows only
 * when the turn number goes up while the board is watched, never on first paint or a resync to the
 * same turn, and it never takes the pointer.
 */
export function TurnBanner({
  turnNumber,
  yours,
  theirs = 'Opponent’s turn',
}: {
  turnNumber: number
  yours: boolean
  /** How the other player's turn reads: a friend table names the friend. */
  theirs?: string
}) {
  const previous = useRef<number | null>(null)
  const [shown, setShown] = useState<TurnAnnouncement | null>(null)

  useEffect(() => {
    const announced = turnAnnouncement(previous.current, turnNumber, yours)
    previous.current = turnNumber
    if (announced) {
      setShown(announced)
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
    <div
      key={shown.turn}
      className={styles.banner}
      data-yours={shown.yours}
      role="status"
      style={{ animationDuration: `${TURN_BANNER_MS}ms` }}
    >
      <strong>{shown.yours ? 'Your turn' : theirs}</strong>
      <span>Turn {shown.turn}</span>
    </div>
  )
}
