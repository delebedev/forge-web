import { fn } from 'storybook/test'
import {
  computerName,
  seatsFor,
  TABLE_SEATS,
  type TableFormat,
  type TableSeat,
  type TableState,
} from '@contract/table-wire'
import type { TableSession, TableView } from './session'

export const STARTERS = {
  krenko: 'Krenko - Goblin Swarm',
  atraxa: 'Atraxa - Counter Growth',
  teval: 'Teval - Graveyard Lands',
  vivi: 'Vivi - Spellslinger',
}

export function person(seat: number, name: string, more: Partial<TableSeat> = {}): TableSeat {
  return { ...empty(seat), kind: 'person', name, connected: true, link: 1, ...more }
}

export function computer(seat: number, deck: string, more: Partial<TableSeat> = {}): TableSeat {
  return { ...empty(seat), kind: 'computer', name: computerName(deck), deck, ready: true, ...more }
}

export function empty(seat: number, kind: 'open' | 'closed' = 'open'): TableSeat {
  return {
    seat,
    kind,
    name: null,
    host: false,
    deck: null,
    ready: false,
    connected: false,
    link: 0,
    left: false,
    player: null,
  }
}

export const ana = (more: Partial<TableSeat> = {}) =>
  person(1, 'Ana', { host: true, deck: STARTERS.krenko, ready: true, ...more })
export const ben = (more: Partial<TableSeat> = {}) =>
  person(2, 'Ben', { deck: STARTERS.atraxa, ready: true, ...more })
export const cleo = (more: Partial<TableSeat> = {}) =>
  person(3, 'Cleo', { deck: 'Lands and dragons', ready: true, ...more })

export function tableOf(
  seats: TableSeat[],
  { you = 1, format = 'commander', ...more }: Partial<TableState> & { format?: TableFormat } = {},
): TableState {
  return {
    format,
    stage: 'lobby',
    game: 0,
    you,
    seats: Array.from(
      { length: TABLE_SEATS },
      (_, index) =>
        seats.find(({ seat }) => seat === index + 1) ??
        empty(index + 1, index >= seatsFor(format) ? 'closed' : 'open'),
    ),
    last: null,
    ...more,
  }
}

/** Four players in a running game, numbered as the relay numbers them. */
export function playing(seats: TableSeat[], more: Partial<TableState> = {}): TableState {
  return tableOf(
    seats.map((seat, index) => ({ ...seat, player: index + 1 })),
    { stage: 'playing', game: 1, ...more },
  )
}

export function viewOf(table: TableState | null, more: Partial<TableView> = {}): TableView {
  const players = table?.seats.filter(({ player }) => player !== null) ?? []
  return {
    link: 'open',
    table,
    screen: 'lobby',
    gameKey: String(table?.game ?? 0),
    people: {
      names: new Map(players.flatMap(({ player, name }) => (name ? [[player!, name]] : []))),
      computers: new Set(
        players.flatMap(({ kind, player }) => (kind === 'computer' ? [player!] : [])),
      ),
      away: new Set(
        players
          .filter(({ kind, connected }) => kind === 'person' && !connected)
          .map(({ player }) => player!),
      ),
    },
    ...more,
  }
}

/**
 * A table without a relay: the lobby's commands change it the way the relay would, so a story can
 * be used. What ends or leaves a game is only recorded.
 */
export function fakeSession(start: TableView) {
  let view = start
  const listeners = new Set<() => void>()
  function show(next: Partial<TableView>) {
    view = { ...view, ...next }
    listeners.forEach((listener) => listener())
  }
  function change(seat: number, to: (seat: TableSeat) => TableSeat) {
    const table = view.table!
    show({
      table: { ...table, seats: table.seats.map((one) => (one.seat === seat ? to(one) : one)) },
    })
  }
  const mine = (to: Partial<TableSeat>) => change(view.table!.you, (seat) => ({ ...seat, ...to }))
  return {
    show,
    snapshot: () => view,
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    rename: fn((name: string) => mine({ name })),
    pickDeck: fn((deck) =>
      change(view.table!.you, (seat) => ({
        ...seat,
        deck: deck?.name ?? null,
        ready: seat.host && !!deck,
      })),
    ),
    setReady: fn((ready: boolean) => mine({ ready })),
    checkDeck: fn<TableSession['checkDeck']>(async () => ({
      mainboard: [{ name: 'Plains', quantity: 99 }],
      sideboard: [],
      commandZone: [{ name: 'Akroma, Angel of Fury', quantity: 1 }],
      errors: [] as string[],
    })),
    concede: fn(),
    backToTable: fn(() => show({ screen: 'lobby' })),
    leave: fn(),
    setSeat: fn((seat, kind) => change(seat, () => empty(seat, kind))),
    seatComputer: fn((seat, deck) => change(seat, () => computer(seat, deck.name))),
    remove: fn((seat: number) => change(seat, () => empty(seat))),
    start: fn<TableSession['start']>(() =>
      show({ screen: 'dealing', table: { ...view.table!, stage: 'starting' } }),
    ),
    stopGame: fn(),
  } satisfies TableSession & { show: (next: Partial<TableView>) => void }
}
