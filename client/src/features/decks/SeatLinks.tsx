import { useEffect, useRef, type ReactNode } from 'react'
import { closeSeat, openSeat, useOpenSeat, useSeatOpen, type SeatDeck } from './open-seat'
import styles from './DeckSurface.module.css'

/** Opens something for a seat in the page, and closes it again. */
function SeatLink({
  owner,
  label,
  openLabel,
  open,
  onOpen,
}: {
  owner: string
  label: string
  openLabel: string
  open: boolean
  onOpen: () => void
}) {
  const button = useRef<HTMLButtonElement>(null)
  const wasOpen = useRef(false)
  useEffect(() => {
    // Closing takes the focus with it; the way back in is the place to go on from.
    if (wasOpen.current && !open && document.activeElement === document.body) {
      button.current?.focus({ preventScroll: true })
    }
    wasOpen.current = open
  }, [open])
  const text = open ? openLabel : label
  return (
    <button
      ref={button}
      type="button"
      className={styles.view}
      aria-label={`${text}: ${owner}`}
      aria-pressed={open}
      onClick={() => (open ? closeSeat() : onOpen())}
    >
      {text}
    </button>
  )
}

/** The ways to see a seat's deck and to change it. */
export function SeatLinks({
  seat,
  owner,
  deck,
  change,
  children,
}: SeatDeck & { children?: ReactNode }) {
  const open = useSeatOpen(seat)
  // The page's own tiles need no way to them until something else is open.
  const covered = useOpenSeat() !== null
  return (
    <div className={styles.links}>
      {deck && (
        <SeatLink
          owner={owner}
          label="View deck"
          openLabel="Viewing"
          open={open === 'deck'}
          onOpen={() => openSeat(seat)}
        />
      )}
      {(change === 'tiles' || (change === 'page' && covered)) && (
        <SeatLink
          owner={owner}
          label={deck ? 'Change' : 'Choose'}
          openLabel="Choosing…"
          open={open === 'choice'}
          onOpen={() => (change === 'page' ? closeSeat() : openSeat(seat, 'choice'))}
        />
      )}
      {children}
    </div>
  )
}
