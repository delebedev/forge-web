/**
 * Which seat's deck a page shows or chooses. It lives in the history entry, so the browser's Back
 * closes it and the page behind keeps its choices.
 */
import { useEffect, useSyncExternalStore } from 'react'
import type { DeckDetail } from '@shared/api/contracts'

/** A place at the table with its deck. */
export interface SeatDeck {
  seat: string
  /** Whose deck this is, such as "Opponent 2’s deck". */
  owner: string
  /** Null while there is none, or this page does not have its list. */
  deck: DeckDetail | null
  /** Where this player chooses the seat's deck: in tiles of its own or on the page itself. */
  change: 'tiles' | 'page' | null
}

/** What a page shows for a seat: its deck, or the decks to choose from. */
export type SeatView = 'deck' | 'choice'

export type OpenSeat = SeatDeck & { view: SeatView }

type HistoryState = { openSeat?: string; view?: SeatView } | null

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

/** The seat the page has open right now. */
export function currentSeat(): string | null {
  return (history.state as HistoryState)?.openSeat ?? null
}

function currentView(): SeatView | null {
  return currentSeat() ? ((history.state as HistoryState)?.view ?? 'deck') : null
}

export function useOpenSeat(): string | null {
  return useSyncExternalStore(subscribe, currentSeat, () => null)
}

/** Shows a seat's deck in the page, or another view of the seat. */
export function openSeat(seat: string, view: SeatView = 'deck'): void {
  const state = { openSeat: seat, view }
  // Going from one deck to the next is still one step away from the page.
  if (currentSeat()) {
    history.replaceState(state, '')
  } else {
    history.pushState(state, '')
  }
  changed()
}

export function closeSeat(): void {
  if (currentSeat() && !closing) {
    closing = true
    history.back()
  }
}

function useView(): SeatView | null {
  return useSyncExternalStore(subscribe, currentView, () => null)
}

/** What the page has open for this seat. */
export function useSeatOpen(seat: string): SeatView | null {
  const open = useOpenSeat() === seat
  const view = useView()
  return open ? view : null
}

/**
 * The seat to show, or null while the page shows its own content. The player's saved deck, given as
 * `mine`, stays open for its own seat while a change to it leaves it unfit to play.
 */
export function useOpenDeck(seats: SeatDeck[], mine: DeckDetail | null = null): OpenSeat | null {
  const seat = useOpenSeat()
  const view = useView()
  const found = seats.find((own) => own.seat === seat)
  const open = found?.seat === 'mine' && !found.deck ? { ...found, deck: mine } : found
  const shown = open && (view === 'choice' ? open.change === 'tiles' : open.deck !== null)
  const lost = seat !== null && !shown
  useEffect(() => {
    // Someone left, or the seat no longer has a deck to show or choose.
    if (lost) {
      closeSeat()
    }
  }, [lost])
  return shown && view ? { ...open, view } : null
}
