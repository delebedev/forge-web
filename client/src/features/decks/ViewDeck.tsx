import { useEffect, useRef } from 'react'
import { closeSeat, openSeat, useViewing } from './open-seat'
import styles from './DeckSurface.module.css'

/** Opens a seat's deck in the page. */
export function ViewDeck({ seat, owner }: { seat: string; owner: string }) {
  const button = useRef<HTMLButtonElement>(null)
  const viewing = useViewing(seat)
  const wasViewing = useRef(false)
  useEffect(() => {
    // Closing the deck takes the focus with it; the way back in is the place to go on from.
    if (wasViewing.current && !viewing && document.activeElement === document.body) {
      button.current?.focus({ preventScroll: true })
    }
    wasViewing.current = viewing
  }, [viewing])
  const label = viewing ? 'Viewing' : 'View deck'
  return (
    <button
      ref={button}
      type="button"
      className={styles.view}
      aria-label={`${label}: ${owner}`}
      aria-pressed={viewing}
      onClick={() => (viewing ? closeSeat() : openSeat(seat))}
    >
      {label}
    </button>
  )
}
