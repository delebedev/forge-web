/** One private table: who sits where, what they may ask for, and what each of them is told. */
import type { ServerWebSocket } from 'bun'
import { randomBytes } from 'node:crypto'
import type { z } from 'zod'
import {
  computerName,
  playingSeats,
  seatsFor,
  startProblem,
  TABLE_CLOSE,
  TABLE_SEATS,
  type CreateTable,
  type Device,
  type LastGame,
  type TableCloseReason,
  type TableCommand,
  type TableDeck,
  type TableEvent,
  type TableFormat,
  type TableSeat,
  type TableSocketQuerySchema,
  type TableState,
} from '../../contract/table-wire.ts'
import { sendOrClose, uniquePlayerName, type SocketUse } from '../access.ts'

export const HOST_SEAT = 1

export type TableSocket = ServerWebSocket<TableSocketData>

export interface Seat {
  readonly number: number
  kind: TableSeat['kind']
  /** Who may take this seat back. Null once they left, so nobody can. */
  owner: { browserId: string; as: number } | null
  /** The page load that connected last. */
  page: string
  name: string | null
  deck: TableDeck | null
  ready: boolean
  link: number
  left: boolean
  player: number | null
  socket: TableSocket | null
}

export interface Table {
  code: string
  logId: string
  createdAt: number
  hostBrowserId: string
  hostAccount: string | null
  format: TableFormat
  stage: TableState['stage']
  game: number
  last: LastGame | null
  seats: Seat[]
  /** Runs while the host is not connected. */
  grace: ReturnType<typeof setTimeout> | undefined
  /** How long it runs. */
  graceMs?: number
  /** The current Commander lobby view. A restart publishes a fresh value. */
  groupStart?: string
  guests: number
  /** For the log. Guests in the order they first connected. */
  hostDevice: Device
  guestDevices: Device[]
  rejoins: number
  messages: number
  bytes: number
}

export interface TableSocketData extends SocketUse {
  /** Set while this connection holds a seat; a refused or replaced one says nothing. */
  place: { table: Table; seat: Seat } | null
  code: string
  browserId: string
  /** Null when the page asked in a way this relay does not understand. */
  query: z.infer<typeof TableSocketQuerySchema> | null
}

export function blank(kind: Seat['kind']): Omit<Seat, 'number'> {
  return {
    kind,
    owner: null,
    page: '',
    name: null,
    deck: null,
    ready: false,
    link: 0,
    left: false,
    player: null,
    socket: null,
  }
}

function view(table: Table, you: Seat, startChanged: boolean): TableState {
  return {
    format: table.format,
    stage: table.stage,
    game: table.game,
    you: you.number,
    seats: publicSeats(table),
    last: table.last,
    hostGraceMs: table.graceMs,
    groupStart: table.groupStart,
    ...(startChanged && { startChanged: true }),
  }
}

function publicSeats(table: Table): TableSeat[] {
  return table.seats.map((seat) => ({
    seat: seat.number,
    kind: seat.kind,
    name: seat.name,
    host: seat.number === HOST_SEAT,
    deck: seat.deck?.name ?? null,
    ready: seat.number === HOST_SEAT || seat.kind === 'computer' ? seat.deck !== null : seat.ready,
    connected: seat.socket !== null,
    link: seat.link,
    left: seat.left,
    player: seat.player,
  }))
}

/** `wanted`, or with the first free number behind it when somebody else here has that name. */
export function uniqueName(table: Table, seat: Seat, wanted: string): string {
  const taken = new Set(
    table.seats.flatMap(({ number, name }) =>
      number !== seat.number && name !== null ? [name.toLowerCase()] : [],
    ),
  )
  return uniquePlayerName(taken, wanted)
}

function send(seat: Seat, event: TableEvent) {
  if (seat.socket !== null) {
    sendOrClose(seat.socket, JSON.stringify(event))
  }
}

export function sendTable(table: Table, seat: Seat, startChanged = false) {
  send(seat, { type: 'table', table: view(table, seat, startChanged) })
}

/** Sends everyone the whole table. */
export function publish(table: Table) {
  table.groupStart =
    table.format === 'commander' && table.stage === 'lobby'
      ? randomBytes(16).toString('hex')
      : undefined
  for (const seat of table.seats) {
    sendTable(table, seat)
  }
}

/** Takes the seat's connection away first, so its close event changes nothing. */
export function hangUp(seat: Seat, reason: TableCloseReason) {
  const { socket } = seat
  if (socket !== null) {
    seat.socket = null
    refuse(socket, reason)
  }
}

export function refuse(socket: TableSocket, reason: TableCloseReason) {
  socket.data.place = null
  socket.close(TABLE_CLOSE[reason], reason)
}

export function toLobby(table: Table, last: LastGame) {
  table.stage = 'lobby'
  table.last = last
  for (const seat of table.seats) {
    if (seat.left) {
      Object.assign(seat, blank('open'))
    }
    seat.ready = false
    seat.player = null
  }
}

/** Off the table for good. During a game the seat stays marked until the game ends. */
function vacate(table: Table, seat: Seat, reason: 'left' | 'removed') {
  hangUp(seat, reason)
  if (table.stage === 'lobby') {
    Object.assign(seat, blank('open'))
  } else {
    seat.left = true
    seat.owner = null
  }
}

export function newTable(
  { format, name }: CreateTable,
  browserId: string,
  account: string | null,
): Table {
  const seats = Array.from({ length: TABLE_SEATS }, (_, index): Seat => {
    const number = index + 1
    return { number, ...blank(number > seatsFor(format) ? 'closed' : 'open') }
  })
  Object.assign(seats[0]!, blank('person'), { owner: { browserId, as: 1 }, name })
  return {
    code: randomBytes(16).toString('hex'),
    logId: randomBytes(4).toString('hex'),
    createdAt: Date.now(),
    hostBrowserId: browserId,
    hostAccount: account,
    format,
    stage: 'lobby',
    game: 0,
    last: null,
    seats,
    grace: undefined,
    guests: 0,
    hostDevice: 'unknown',
    guestDevices: [],
    rejoins: 0,
    messages: 0,
    bytes: 0,
  }
}

/** Numbers the players in seat order, so a closed seat leaves no gap. */
function start(table: Table) {
  table.stage = 'starting'
  table.game++
  let player = 0
  for (const seat of playingSeats(table.seats)) {
    seat.player = ++player
  }
}

/** Tells the page that runs the game whom to deal in. Nobody else ever gets a list. */
export function deal(table: Table) {
  send(table.seats[0]!, {
    type: 'deal',
    game: table.game,
    format: table.format,
    players: table.seats.flatMap(({ number, kind, player, deck }) =>
      player === null || deck === null ? [] : [{ seat: number, person: kind === 'person', deck }],
    ),
  })
}

/** `close` is missing: it ends the table, which is the relay's to do. */
type SeatCommand = Exclude<TableCommand, { type: 'close' }>

/** Whether the table changed. False for a command that does not fit the stage or the seat. */
export function apply(table: Table, seat: Seat, command: SeatCommand): boolean {
  const lobby = table.stage === 'lobby'
  switch (command.type) {
    case 'name':
      seat.name = uniqueName(table, seat, command.name)
      return true
    case 'deck':
      if (lobby) {
        seat.deck = command.deck
        seat.ready = false
      }
      return lobby
    case 'ready':
      if (!lobby || seat.number === HOST_SEAT || seat.deck === null) {
        return false
      }
      seat.ready = command.ready
      return true
    case 'leave':
      if (seat.number === HOST_SEAT) {
        return false
      }
      vacate(table, seat, 'left')
      return true
    default:
      return seat.number === HOST_SEAT && applyHost(table, command)
  }
}

function applyHost(
  table: Table,
  command: Exclude<SeatCommand, { type: 'name' | 'deck' | 'ready' | 'leave' }>,
): boolean {
  const lobby = table.stage === 'lobby'
  switch (command.type) {
    case 'seat':
    case 'computer': {
      const seat = table.seats[command.seat - 1]!
      if (
        !lobby ||
        seat.kind === 'person' ||
        seat.number > seatsFor(table.format) ||
        (table.format === 'draft' && command.type === 'computer')
      ) {
        return false
      }
      if (command.type === 'seat') {
        Object.assign(seat, blank(command.to))
      } else {
        const name = uniqueName(table, seat, computerName(command.deck.name))
        Object.assign(seat, blank('computer'), { name, deck: command.deck })
      }
      return true
    }
    case 'remove': {
      const seat = table.seats[command.seat - 1]!
      if (seat.number === HOST_SEAT || seat.owner === null || (!lobby && seat.socket !== null)) {
        return false
      }
      vacate(table, seat, 'removed')
      return true
    }
    case 'start': {
      const withGroup = command.groupStart !== undefined
      if (
        !lobby ||
        (withGroup && command.groupStart !== table.groupStart) ||
        startProblem(publicSeats(table), withGroup) !== null
      ) {
        return false
      }
      start(table)
      return true
    }
    case 'started':
      if (table.stage !== 'starting' || command.game !== table.game) {
        return false
      }
      table.stage = 'playing'
      return true
    case 'failed': {
      if (lobby || command.game !== table.game) {
        return false
      }
      if (table.stage === 'playing') {
        toLobby(table, { how: 'failed', game: table.game, begun: true, refused: null })
        return true
      }
      const seat = table.seats.find(({ player }) => player !== null && player === command.player)
      const refused = seat?.deck ? { name: seat.name ?? '', deck: seat.deck.name } : null
      toLobby(table, { how: 'failed', game: table.game, refused })
      return true
    }
    case 'finished': {
      const { game, winner } = command
      const seat = table.seats.find(({ player }) => player !== null && player === winner)
      if (table.stage !== 'playing' || game !== table.game) {
        return false
      }
      if (winner === null || winner === 'computers') {
        toLobby(table, { how: winner ?? 'draw', game })
      } else if (seat) {
        toLobby(table, { how: 'won', game, name: seat.name ?? '' })
      } else {
        return false
      }
      return true
    }
    case 'stop':
      if (lobby || command.game !== table.game) {
        return false
      }
      toLobby(table, { how: 'stopped', game: table.game })
      return true
  }
}
