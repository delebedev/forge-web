/** What the table's page and its connection agree on. `TableRoom` provides it; the page draws it. */
import type { GuestReturn } from './owned-save'
import type { StartInvite } from './nearby-invite'
import type { StartPair } from './nearby-pair'
import type { TablePeople } from '@features/match/people'
import type {
  TableCloseReason,
  TableDeck,
  TableFormat,
  TableSeat,
  TableState,
} from '@contract/table-wire'

/** An absent host may have closed the table or may still come back with its save. */
export type TableLinkEnd = TableCloseReason | 'lost' | 'hostUnavailable'

// Only a final answer from the host can invalidate a guest's saved seat.
export function seatReleased(reason?: TableLinkEnd) {
  return reason === 'left' || reason === 'removed' || reason === 'hostLeft'
}

export type TableEnd =
  | TableLinkEnd
  /** Left while the connection was down; `left` once the table has heard it. */
  | 'leaving'

export interface NearbyStatus {
  state: 'available' | 'waiting' | 'connecting' | 'direct' | 'fallback'
  count: number
}

export interface TableView {
  forwardingUnavailable?: boolean
  nearby?: NearbyStatus
  /** `retrying`: the connection dropped and the page is getting it back. */
  link: 'connecting' | 'open' | 'retrying' | 'over'
  end?: TableEnd
  /** A guest can reach the relay, but the host is away. */
  hostUnavailable?: boolean
  /** The relay's latest table; null until it first answers. Kept while `retrying`. */
  table: TableState | null
  /**
   * What to show. `game` starts when this page is in the match and lasts until the person goes back
   * to the table, so the final board stays up after the relay's table is already a lobby again.
   */
  screen: 'lobby' | 'dealing' | 'game'
  /** Changes with every new game or rejoin; the board's React key. */
  gameKey: string
  /** Only the host rebuilds the saved worker before allowing guests back. */
  recovery?: 'restoring' | 'failed'
  /** The page that runs the engine is waiting for one of its game files. */
  downloadWaiting?: boolean
  /**
   * A guest's connection, or the host's, was lost, and the host's page has not dealt this page back in.
   * Until it does, it hears nothing from this board.
   */
  rejoining?: boolean
  /** For the board: names are fixed when the game starts, `away` follows the connections. */
  people: TablePeople
}

export interface TableSession {
  joinedNearby?: boolean
  savedSeat?: GuestReturn
  inviteNearby?: StartInvite
  pairNearby?: StartPair
  tryNearby?: () => void
  snapshot: () => TableView
  subscribe: (listener: () => void) => () => void

  rename: (name: string) => void
  pickDeck: (deck: TableDeck | null) => void
  setReady: (ready: boolean) => void
  /** The shape a deck list `checker` has. A guest's list is checked by the host. */
  checkDeck: (text: string, gameType: string | undefined, importing: boolean) => Promise<unknown>
  concede: () => void
  /** From the final board back to the lobby. */
  backToTable: () => void
  /** For good. Ends the table if this is the host. */
  leave: () => void

  // The host's.
  setSeat: (seat: number, to: 'open' | 'closed') => void
  seatComputer: (seat: number, deck: TableDeck) => void
  remove: (seat: number) => void
  /** From the lobby rendered when the host clicked Start. */
  start: (groupStart?: string) => void
  /** Ends the running game without a winner; everybody goes back to the lobby. */
  stopGame: () => void
}

export function peopleAt({ game, seats }: TableState, previous: TableView): TablePeople {
  const players = seats.flatMap((seat) =>
    seat.player === null ? [] : [{ ...seat, id: seat.player }],
  )
  const numbers = (which: (seat: TableSeat) => boolean) =>
    new Set(players.filter(which).map(({ id }) => id))
  return {
    names:
      previous.table?.game === game && previous.people.names.size
        ? previous.people.names
        : new Map(players.map(({ id, name }) => [id, name ?? `Player ${id}`])),
    computers: numbers(({ kind }) => kind === 'computer'),
    away: numbers(({ kind, connected, left }) => kind === 'person' && !connected && !left),
  }
}

export type CreateProblem = 'busy' | 'slow-down' | 'cookies' | 'capacity' | 'unavailable'
/** `busy` carries the code of the table this browser already hosts. */
export type CreateTableResult = { code: string } | { problem: CreateProblem; code?: string }
export type CreateTableFn = (format: TableFormat, name: string) => Promise<CreateTableResult>
