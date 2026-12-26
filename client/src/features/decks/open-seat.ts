/**
 * Which seat's deck a page shows. It lives in the history entry, so the browser's Back closes the
 * deck and the page behind it keeps its choices.
 */
import { useEffect, useSyncExternalStore } from 'react'
import type { DeckDetail } from '@shared/api/contracts'

/** A deck a page can show. */
export interface SeatDeck {
  seat: string
  /** Whose deck this is, such as "Opponent 2’s deck". */
  owner: string
  deck: DeckDetail | null | undefined
}

const listeners = new Set<() => void>()
let closing = false

function changed() {
  closing = false
  for (const notify of listeners) {
    notify()
  }
}

function subscribe(listener: () => void) {
  if (!listeners.size) {
    // The page may have gone before the browser finished going back.
    closing = false
    window.addEventListener('popstate', changed)
  }
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
    if (!listeners.size) {
      window.removeEventListener('popstate', changed)
    }
  }
}

function current(): string | null {
  const state = history.state as { openSeat?: string } | null
  return state?.openSeat ?? null
}

function useOpenSeat(): string | null {
  return useSyncExternalStore(subscribe, current, () => null)
}

export function openSeat(seat: string): void {
  const state = { openSeat: seat }
  // Going from one deck to the next is still one step away from the page.
  if (current()) {
    history.replaceState(state, '')
  } else {
    history.pushState(state, '')
  }
  changed()
}

export function closeSeat(): void {
  if (current() && !closing) {
    closing = true
    history.back()
  }
}

/** Whether this seat's deck is the one on show. */
export function useViewing(seat: string): boolean {
  return useOpenSeat() === seat
}

/** The deck to show, or null while the page shows its own content. */
export function useOpenDeck(seats: SeatDeck[]): (SeatDeck & { deck: DeckDetail }) | null {
  const seat = useOpenSeat()
  const open = seats.find((own) => own.seat === seat)
  const lost = seat !== null && !open?.deck
  useEffect(() => {
    // Someone left, or the seat no longer has a deck to show.
    if (lost) {
      closeSeat()
    }
  }, [lost])
  return open?.deck ? { ...open, deck: open.deck } : null
}
