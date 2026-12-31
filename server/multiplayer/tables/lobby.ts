/** Bun connections to a relay-hosted table. */
import type { ServerWebSocket } from 'bun'
import { randomBytes } from 'node:crypto'
import type { z } from 'zod'
import {
  TABLE_CLOSE,
  type CreateTable,
  type Device,
  type TableCloseReason,
  type TableCommand,
  type TableEvent,
  type TableSocketQuerySchema,
} from '../../contract/table-wire.ts'
import {
  applyLobby,
  createLobby,
  lobbyView,
  lobbyDeal,
  type Lobby,
  type LobbySeat,
} from '../../contract/table-lobby.ts'
import { sendOrClose, type SocketUse } from '../access.ts'

export { HOST_SEAT, blank, uniqueName, toLobby } from '../../contract/table-lobby.ts'

export type TableSocket = ServerWebSocket<TableSocketData>
type Owner = { browserId: string; as: number }
export type Seat = LobbySeat<Owner, TableSocket>

export interface Table extends Lobby<Seat> {
  code: string
  logId: string
  createdAt: number
  hostBrowserId: string
  hostAccount: string | null
  /** Runs while the host is not connected. */
  grace: ReturnType<typeof setTimeout> | undefined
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

function send(seat: Seat, event: TableEvent) {
  if (seat.socket !== null) {
    sendOrClose(seat.socket, JSON.stringify(event))
  }
}

export function sendTable(table: Table, seat: Seat, startChanged = false) {
  send(seat, { type: 'table', table: lobbyView(table, seat, startChanged) })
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

export function newTable(
  { format, name }: CreateTable,
  browserId: string,
  account: string | null,
): Table {
  return {
    ...createLobby<Owner, TableSocket>({ format, name }, { browserId, as: 1 }),
    code: randomBytes(16).toString('hex'),
    logId: randomBytes(4).toString('hex'),
    createdAt: Date.now(),
    hostBrowserId: browserId,
    hostAccount: account,
    grace: undefined,
    guests: 0,
    hostDevice: 'unknown',
    guestDevices: [],
    rejoins: 0,
    messages: 0,
    bytes: 0,
  }
}

export function deal(table: Table) {
  send(table.seats[0]!, lobbyDeal(table))
}

export function apply(
  table: Table,
  seat: Seat,
  command: Exclude<TableCommand, { type: 'close' }>,
): boolean {
  return applyLobby(table, seat, command, hangUp)
}
