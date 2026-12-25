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

export type OpenSeat = SeatDeck & { choosing: boolean }

type HistoryState = { openSeat?: string; choosing?: boolean } | null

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
  return (history.state as HistoryState)?.openSeat ?? null
}

function choosing(): boolean {
  return (history.state as HistoryState)?.choosing ?? false
}

export function useOpenSeat(): string | null {
  return useSyncExternalStore(subscribe, current, () => null)
}

/** Shows a seat's deck in the page, or the decks to choose from. */
export function openSeat(seat: string, choosing = false): void {
  const state = { openSeat: seat, choosing }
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

function useChoosing(): boolean {
  return useSyncExternalStore(subscribe, choosing, () => false)
}

/** What the page has open for this seat. */
export function useSeatOpen(seat: string): 'deck' | 'choice' | null {
  const open = useOpenSeat() === seat
  const choice = useChoosing()
  return open ? (choice ? 'choice' : 'deck') : null
}

/** The seat to show, or null while the page shows its own content. */
export function useOpenDeck(seats: SeatDeck[]): OpenSeat | null {
  const seat = useOpenSeat()
  const choosing = useChoosing()
  const open = seats.find((own) => own.seat === seat)
  const shown = open && (choosing ? open.change === 'tiles' : open.deck !== null)
  const lost = seat !== null && !shown
  useEffect(() => {
    // Someone left, or the seat no longer has a deck to show or choose.
    if (lost) {
      closeSeat()
    }
  }, [lost])
  return shown ? { ...open, choosing } : null
}
