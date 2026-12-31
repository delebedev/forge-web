import type { Server } from 'bun'
import {
  CreateTableSchema,
  HOST_GRACE_MS,
  LOBBY_GRACE_MS,
  TABLE_PACKET_HEADER,
  TABLE_SOCKET,
  TABLE_VERSION,
  TableCommandSchema,
  TableSocketQuerySchema,
  type CreateTable,
  type LastGame,
  type TableCloseReason,
  type TableCode,
  type TableDeck,
} from '../../contract/table-wire.ts'
import {
  acceptFrame,
  browserLogId,
  NO_STORE,
  parseRelayJson,
  ping,
  PING_MS,
  secondsSince,
  sendOrClose,
  socketUse,
  type FriendAccess,
} from '../access.ts'
import { pauseSocket, RESTART_GRACE_MS, type Handover } from '../handover.ts'
import {
  apply,
  blank,
  deal,
  HOST_SEAT,
  hangUp,
  newTable,
  publish,
  refuse,
  sendTable,
  toLobby,
  uniqueName,
  type Table,
  type TableSocket,
  type TableSocketData,
} from './lobby.ts'
import { empty, json, readBounded, type Routes } from '../../platform/http.ts'
import { Logger } from '../../platform/log.ts'

const MAX_TABLES = 64
const MAX_CREATE_BYTES = 4096

type EndReason = 'host-closed' | 'host-gone' | 'shutdown' | 'reservation-ended'

interface DraftPlayer {
  browserId: string
  name: string
  deck: TableDeck
}

interface Reservation {
  played: boolean
  deadline: ReturnType<typeof setTimeout>
  ended: (() => void) | null
  dealt: () => void
}

export interface ReservedDuel {
  code: string
  played: () => boolean
  playing: () => boolean
  hostPage: (podConnected: boolean) => string | null
  close: () => void
  releasePod: () => void
}

/**
 * One line per table when it ends, and one when each of its games starts and ends. `table` is a random id made for the log and `host` a one-way
 * hash of the host's relay cookie. Lines never carry codes, names, lists, cookies or addresses.
 */
const log = new Logger('forge.web.server.friends.TableRelay')

export class TableRelay {
  private readonly tables = new Map<string, Table>()
  private readonly reservations = new Map<string, Reservation>()
  private readonly access: FriendAccess
  private readonly handover: Handover
  private timer: ReturnType<typeof setInterval> | undefined

  constructor(access: FriendAccess, handover: Handover) {
    this.access = access
    this.handover = handover
  }

  restore(saved: readonly Table[]) {
    for (const table of saved) {
      this.add(table, Math.max(RESTART_GRACE_MS, this.graceFor(table)))
    }
    log.info('Tables restored', { restored: saved.length, open: this.tables.size })
  }

  routes(playerOf: (req: Request) => string | null): Routes {
    return {
      '/api/friends/tables': {
        POST: async ({ req, ip }) => {
          const browserId = this.access.creator(req, ip)
          if (browserId === 429) {
            return this.decline(429, 'rate-limit')
          }
          if (typeof browserId === 'number') {
            return empty(browserId, NO_STORE)
          }
          const wanted = await readCreate(req)
          if (wanted === null) {
            return empty(400, NO_STORE)
          }
          if (this.handover.stopping) {
            return this.decline(503, 'restart')
          }
          for (const { code, hostBrowserId } of this.tables.values()) {
            if (hostBrowserId === browserId && !this.reservations.has(code)) {
              return json({ code } satisfies TableCode, 409, NO_STORE)
            }
          }
          if (this.tables.size >= MAX_TABLES) {
            return this.decline(503, 'capacity')
          }
          const { code } = this.create(wanted, browserId, playerOf(req))
          return json({ code } satisfies TableCode, 201, NO_STORE)
        },
      },
    }
  }

  /** Accepts any connection of a known browser: only an open socket can be told why it is closed. */
  upgrade(
    req: Request,
    url: URL,
    server: Server<TableSocketData>,
    ip: string,
  ): Response | undefined {
    const code = url.pathname.slice(TABLE_SOCKET.length)
    if (this.handover.refuses(this.tables.has(code))) {
      return empty(503, NO_STORE)
    }
    const browserId = this.access.connector(req, ip)
    if (browserId === null) {
      return empty(404, NO_STORE)
    }
    const query = TableSocketQuerySchema.safeParse(Object.fromEntries(url.searchParams))
    const data: TableSocketData = {
      place: null,
      code,
      browserId,
      query: query.success && query.data.v === TABLE_VERSION ? query.data : null,
      ...socketUse(Date.now()),
    }
    return server.upgrade(req, { headers: NO_STORE, data }) ? undefined : empty(404, NO_STORE)
  }

  open(socket: TableSocket) {
    const { code, browserId, query } = socket.data
    if (query === null) {
      return refuse(socket, 'protocol')
    }
    const table = this.tables.get(code)
    if (table === undefined) {
      return refuse(socket, 'gone')
    }
    const { page, as, game, device } = query
    let seat = table.seats.find(
      ({ owner }) => owner !== null && owner.browserId === browserId && owner.as === as,
    )
    if (seat === undefined) {
      if (this.reservations.has(code)) {
        return refuse(socket, 'full')
      }
      if (table.stage !== 'lobby') {
        return refuse(socket, 'started')
      }
      seat = table.seats.find(({ kind }) => kind === 'open')
      if (seat === undefined) {
        return refuse(socket, 'full')
      }
      Object.assign(seat, blank('person'), { owner: { browserId, as } })
      seat.name = uniqueName(table, seat, `Player ${seat.number}`)
      table.guests++
    } else if (seat.number === HOST_SEAT) {
      if (seat.socket !== null && seat.page !== page) {
        return refuse(socket, 'hosting')
      }
      clearTimeout(table.grace)
      // The game runs in the host's page: only that page, still running it, can go on.
      if (table.stage !== 'lobby' && (seat.page !== page || game !== table.game)) {
        toLobby(table, { how: 'host-reloaded', game: table.game })
        this.logGame('Table game ended', table, 'host-reloaded')
      }
    }
    if (seat.socket !== null && seat.page === page) {
      // The page already gave this connection up, so no reason goes with it.
      const stale = seat.socket
      seat.socket = null
      stale.data.place = null
      stale.close(1000)
    } else {
      hangUp(seat, 'elsewhere')
    }
    if (seat.link > 0) {
      table.rejoins++
    } else if (seat.number === HOST_SEAT) {
      table.hostDevice = device
    } else {
      table.guestDevices.push(device)
    }
    seat.link++
    seat.page = page
    seat.socket = socket
    socket.data.place = { table, seat }
    publish(table)
  }

  message(socket: TableSocket, data: string | Buffer) {
    const { place } = socket.data
    if (place === null) {
      return
    }
    const { table, seat } = place
    const { stage } = table
    const size = Buffer.byteLength(data)
    if (!acceptFrame(socket.data, size, Date.now())) {
      socket.close(1008, 'Frame rate exceeded')
      return
    }
    table.messages++
    table.bytes += size
    if (typeof data === 'string') {
      const command = parseRelayJson(TableCommandSchema, data)
      if (command === null) {
        this.unreadable(socket)
      } else if (command.type === 'close' && seat.number === HOST_SEAT) {
        hangUp(seat, 'left')
        this.end(table, 'host-closed', 'hostLeft')
      } else if (
        this.reservations.has(table.code) &&
        (command.type === 'deck' ||
          command.type === 'ready' ||
          (command.type === 'start' && table.game > 0))
      ) {
        // A pod reserves one game with two agreed builds. Changes belong back in the pod.
        sendTable(table, seat)
      } else if (command.type !== 'close' && apply(table, seat, command)) {
        const reservation = this.reservations.get(table.code)
        if (reservation !== undefined) {
          if (command.type === 'started') {
            reservation.played = true
            clearTimeout(reservation.deadline)
          } else if (
            !reservation.played &&
            (command.type === 'leave' || command.type === 'remove')
          ) {
            this.callOff(table)
            return
          }
        }
        publish(table)
        if (command.type === 'start') {
          deal(table)
          reservation?.dealt()
          this.logGame('Table game started', table)
        } else if (stage !== 'lobby' && table.stage === 'lobby') {
          const { last } = table
          const broke = last?.how === 'failed' && last.begun
          this.logGame('Table game ended', table, broke ? 'broke' : last?.how)
        }
      } else {
        // The page acted on an older table.
        const startChanged =
          seat.number === HOST_SEAT &&
          table.stage === 'lobby' &&
          command.type === 'start' &&
          command.groupStart !== undefined &&
          command.groupStart !== table.groupStart
        sendTable(table, seat, startChanged)
      }
    } else if (data.length < TABLE_PACKET_HEADER) {
      this.unreadable(socket)
    } else if (seat.number === HOST_SEAT) {
      const to = table.seats[data[0]! - 1]
      if (to !== undefined && to !== seat && to.socket !== null) {
        sendOrClose(to.socket, data)
      }
    } else {
      data[0] = seat.number
      const host = table.seats[0]!.socket
      if (host !== null) {
        sendOrClose(host, data)
      }
    }
  }

  close(socket: TableSocket) {
    const { place } = socket.data
    if (place === null) {
      return
    }
    socket.data.place = null
    const { table, seat } = place
    seat.socket = null
    if (seat.number === HOST_SEAT) {
      this.awaitHost(table, this.graceFor(table))
    }
    publish(table)
  }

  /** What the next server restores: every table but the games of a draft pod. */
  kept(): Table[] {
    return [...this.tables.values()].filter(({ code }) => !this.reservations.has(code))
  }

  /** Running games of draft pods. A restart ends them, and no other game at a table. A release that starts by itself asks before the switch. */
  draftGames(): number {
    return [...this.tables.values()].filter(
      ({ code, stage }) => this.reservations.has(code) && stage !== 'lobby',
    ).length
  }

  /** Lets the pages of saved tables wait for the next server. The rest end here. */
  stop(saved: boolean) {
    if (saved) {
      const paused = this.kept()
      for (const table of paused) {
        this.pause(table)
      }
      log.info('Tables saved', { saved: paused.length })
    }
    for (const table of [...this.tables.values()]) {
      this.end(table, 'shutdown', 'restart')
    }
  }

  /** The seats and decks are ready before either browser is told its table code. */
  reserveDraftDuel(
    host: DraftPlayer,
    guest: DraftPlayer,
    { dealt, ended }: { dealt: () => void; ended: () => void },
  ): ReservedDuel | null {
    if (this.tables.size >= MAX_TABLES) {
      return null
    }
    const table = this.create({ format: 'draft', name: host.name }, host.browserId, null)
    table.seats[0]!.deck = host.deck
    Object.assign(table.seats[1]!, blank('person'), {
      owner: { browserId: guest.browserId, as: 1 },
      name: guest.name,
      deck: guest.deck,
      ready: true,
    })
    table.guests = 1
    const close = () => this.end(table, 'reservation-ended', 'gone')
    const reservation: Reservation = {
      played: false,
      deadline: setTimeout(close, HOST_GRACE_MS).unref(),
      ended,
      dealt,
    }
    this.reservations.set(table.code, reservation)
    const hostSeat = table.seats[0]!
    return {
      code: table.code,
      played: () => reservation.played,
      playing: () => table.stage === 'playing',
      hostPage: (podConnected) =>
        table.stage !== 'lobby' && (podConnected || hostSeat.socket !== null)
          ? hostSeat.page
          : null,
      close,
      releasePod: () => {
        if (reservation.played) {
          reservation.ended = null
        } else {
          this.callOff(table)
        }
      },
    }
  }

  /** A person ended a reserved game before it was dealt, so nobody's page may take it for a fault. */
  private callOff(table: Table) {
    if (table.stage !== 'lobby') {
      this.logGame('Table game ended', table, 'reservation-ended')
      toLobby(table, { how: 'stopped', game: table.game })
      publish(table)
    }
    this.end(table, 'reservation-ended', 'gone')
  }

  private create(wanted: CreateTable, browserId: string, account: string | null): Table {
    const table = newTable(wanted, browserId, account)
    this.add(table)
    return table
  }

  private add(table: Table, grace = HOST_GRACE_MS) {
    this.tables.set(table.code, table)
    this.awaitHost(table, grace)
    this.timer ??= setInterval(() => this.pingAll(), PING_MS).unref()
  }

  /** Forgets the table here without ending it for anyone. */
  private pause(table: Table) {
    this.tables.delete(table.code)
    clearTimeout(table.grace)
    for (const { socket } of table.seats) {
      if (socket !== null) {
        socket.data.place = null
        pauseSocket(socket)
      }
    }
  }

  private unreadable(socket: TableSocket) {
    this.close(socket)
    refuse(socket, 'protocol')
  }

  /** Nobody has the invite of a table whose host never came, and a draft pod's reserved game has no next one. */
  private graceFor({ code, stage, seats }: Table): number {
    const lobby = stage === 'lobby' && seats[0]!.link > 0 && !this.reservations.has(code)
    return lobby ? LOBBY_GRACE_MS : HOST_GRACE_MS
  }

  private awaitHost(table: Table, grace: number) {
    clearTimeout(table.grace)
    table.graceMs = grace
    table.grace = setTimeout(() => this.end(table, 'host-gone', 'hostLeft'), grace)
    table.grace.unref()
  }

  private pingAll() {
    const now = Date.now()
    for (const { seats } of this.tables.values()) {
      for (const { socket } of seats) {
        if (socket !== null) {
          ping(socket, now)
        }
      }
    }
  }

  private decline(status: 429 | 503, reason: string) {
    log.info('Table refused', { status, reason, open: this.tables.size })
    return empty(status, NO_STORE)
  }

  /** The counts say what a restart of the relay would interrupt at that moment. */
  private logGame(
    message: 'Table game started' | 'Table game ended',
    table: Table,
    how?: LastGame['how'] | 'broke' | EndReason,
  ) {
    const tables = [...this.tables.values()]
    const connected = tables.flatMap(({ seats }) => seats.filter(({ socket }) => socket !== null))
    log.info(message, {
      table: table.logId,
      game: table.game,
      how,
      hostDevice: table.hostDevice,
      guestDevices: table.guestDevices.join(),
      open: tables.length,
      inGame: tables.filter(({ stage }) => stage !== 'lobby').length,
      connected: connected.length,
    })
  }

  private end(table: Table, why: EndReason, reason: TableCloseReason) {
    if (!this.tables.delete(table.code)) {
      return
    }
    clearTimeout(table.grace)
    const reservation = this.reservations.get(table.code)
    if (reservation !== undefined) {
      clearTimeout(reservation.deadline)
      this.reservations.delete(table.code)
    }
    for (const seat of table.seats) {
      hangUp(seat, reason)
    }
    if (table.stage !== 'lobby') {
      this.logGame('Table game ended', table, why)
    }
    log.info('Table closed', {
      table: table.logId,
      reason: why,
      pod: reservation !== undefined,
      host: browserLogId(table.hostBrowserId),
      hostAccount: table.hostAccount ?? undefined,
      format: table.format,
      stage: table.stage,
      games: table.game,
      guests: table.guests,
      hostDevice: table.hostDevice,
      guestDevices: table.guestDevices.join(),
      rejoins: table.rejoins,
      durationS: secondsSince(table.createdAt),
      messages: table.messages,
      bytes: table.bytes,
      open: this.tables.size,
    })
    if (this.tables.size === 0) {
      clearInterval(this.timer)
      this.timer = undefined
    }
    reservation?.ended?.()
  }
}

async function readCreate(req: Request): Promise<CreateTable | null> {
  const body = await readBounded(req, MAX_CREATE_BYTES)
  return body === null ? null : parseRelayJson(CreateTableSchema, new TextDecoder().decode(body))
}
