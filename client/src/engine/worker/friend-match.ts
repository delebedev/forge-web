/** A match in this page's engine with people in more than one seat. */
import type { BrowserMatchSource } from './browser-match-source'

export type BrowserFriendMatch = {
  matchId: string
  source: BrowserMatchSource
  receiveGuest(seat: number, frame: Uint8Array): Promise<void>
  detachGuest(seat: number): Promise<void>
}

export type FriendMatchState = {
  /** Every seat a person plays, this page's seat 1 included. */
  people: number[]
  onGuestFrame: (seat: number, frame: Uint8Array) => void
}
