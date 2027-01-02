/** A match in this page's engine with people in more than one seat. */
import type { BrowserEngine, BrowserMatch } from './browser-engine'
import type { EngineCopy } from './engine-tape'
import { GuestPrintings } from './guest-printings'
import type { CardMeta } from '../state/gre-view-types'
import type { HostJournal } from './host-journal'
import type { BrowserMatchSource } from './browser-match-source'
import { HostRestoreError } from './host-restore-progress'

export type BrowserFriendMatch = {
  matchId: string
  source: BrowserMatchSource
  guestCardMeta(seat: number, ids: number[]): Promise<Map<number, CardMeta>>
  receiveGuest(seat: number, frame: Uint8Array): Promise<void>
  detachGuest(seat: number): Promise<void>
}

export type FriendMatchState = {
  /** Every seat a person plays, this page's seat 1 included. */
  people: number[]
  journal?: HostJournal
  onGuestFrame: (seat: number, frame: Uint8Array) => void
}

export type FriendsDeal = [
  decks: string[],
  people: number[],
  seed: number,
  gameType: 'constructed' | 'commander' | 'commander-2hg' | 'commander-archenemy' | 'draft',
  onGuestFrame: FriendMatchState['onGuestFrame'],
  matchId?: string,
  journal?: HostJournal,
]

interface WorkerAccess {
  ready(restart?: boolean): Promise<void>
  deal(friend: FriendMatchState, cuts?: number[]): Promise<BrowserMatch>
  load(
    id: string,
    copy: EngineCopy,
    cuts: number[],
    friend: FriendMatchState,
  ): Promise<BrowserMatch>
  replay(op: { seat: number; bytes?: Uint8Array }): Promise<number | undefined>
  input(source: BrowserMatchSource, seat: number, bytes?: Uint8Array): Promise<number | undefined>
}

/** Rebuild a host match privately. Only the reconnected guest's own projection authorizes lookups. */
export async function openFriends(
  engine: Pick<BrowserEngine, 'releaseId' | 'randomPosition' | 'liveAiClock' | 'fetchCardMeta'>,
  [decks, people, , , onGuestFrame, matchId, journal]: FriendsDeal,
  worker: WorkerAccess,
): Promise<BrowserFriendMatch> {
  const visible = new Map(people.map((seat) => [seat, new GuestPrintings()]))
  const printed = decks.some((deck) => deck.includes(') '))
  let active = false
  const friend: FriendMatchState = {
    people,
    journal,
    onGuestFrame: (seat, frame) => {
      if (!active) {
        return
      }
      if (printed) {
        visible.get(seat)?.observe(frame)
      }
      onGuestFrame(seat, frame)
    },
  }
  const progress = journal?.restoreProgress
  const ready = (restart?: boolean) =>
    progress ? progress.load(() => worker.ready(restart)) : worker.ready(restart)
  let attemptedCopy = false
  const start = async (cuts?: number[], copy?: EngineCopy) => {
    if (copy && matchId) {
      attemptedCopy = true
      const restored = await worker.load(matchId, copy, cuts ?? [], friend)
      if ((await engine.randomPosition()) !== copy.random) {
        throw new HostRestoreError('random-differs', 'Random stream differs from the copy')
      }
      return restored
    }
    if (attemptedCopy) {
      await ready(true)
    }
    return worker.deal(friend, cuts)
  }
  if (journal) {
    await ready()
  }
  const match = journal
    ? await journal.openMatch(engine.releaseId, start, worker.replay, () => engine.liveAiClock())
    : await start()
  active = true
  return {
    ...match,
    guestCardMeta: async (seat, ids) => {
      const allowed = await visible.get(seat)?.visible(ids)
      return allowed?.length ? engine.fetchCardMeta(allowed) : new Map()
    },
    receiveGuest: async (seat, frame) => {
      await worker.input(match.source, seat, frame)
    },
    detachGuest: async (seat) => {
      await worker.input(match.source, seat)
    },
  }
}
