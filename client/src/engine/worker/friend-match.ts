/** A match in this page's engine with people in more than one seat. */
import type { BrowserMatchSource } from './browser-match-source'

// Leave room for thousands of normal GRE inputs while keeping a private journal bounded.
const FRIEND_INPUT_JOURNAL_BYTES = 2_000_000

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
  inputs: { seat: number; payload: Uint8Array }[]
  journalBytesRemaining: number
}

export function friendMatchState(
  people: number[],
  onGuestFrame: FriendMatchState['onGuestFrame'],
): FriendMatchState {
  return { people, onGuestFrame, inputs: [], journalBytesRemaining: FRIEND_INPUT_JOURNAL_BYTES }
}
