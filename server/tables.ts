import type { Server } from 'bun'
import type { z } from 'zod'
import {
  CreateTableSchema,
  HOST_GRACE_MS,
  TABLE_PACKET_HEADER,
  TABLE_SOCKET,
  TABLE_VERSION,
  TableCommandSchema,
  TableSocketQuerySchema,
  type CreateTable,
  type TableCloseReason,
  type TableCode,
  type TableCommand,
} from './contract/table-wire.ts'
import {
  acceptFrame,
  browserLogId,
  NO_STORE,
  ping,
  PING_MS,
  secondsSince,
  sendOrClose,
  socketUse,
  type FriendAccess,
} from './friend-access.ts'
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
} from './table-lobby.ts'
import { empty, json, readBounded, type Routes } from './platform/http.ts'
import { Logger } from './platform/log.ts'

const MAX_TABLES = 64
const MAX_CREATE_BYTES = 4096

type EndReason = 'host-closed' | 'host-gone' | 'shutdown'

/**
 * One line per table, when it ends. `table` is a random id made for the log and `host` a one-way
 * hash of the host's relay cookie. Lines never carry codes, names, lists, cookies or addresses.
 */
const log = new Logger('forge.web.server.friends.TableRelay')

export class TableRelay {
  private readonly tables = new Map<string, Table>()
  private readonly access: FriendAccess
  private timer: ReturnType<typeof setInterval> | undefined

  constructor(access: FriendAccess) {
    this.access = access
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
          for (const { code, hostBrowserId } of this.tables.values()) {
            if (hostBrowserId === browserId) {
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

  matches(url: URL): boolean {
    return url.pathname.startsWith(TABLE_SOCKET)
  }

  /** Accepts any connection of a known browser: only an open socket can be told why it is closed. */
  upgrade(
    req: Request,
    url: URL,
    server: Server<TableSocketData>,
    ip: string,
  ): Response | undefined {
    const browserId = this.access.connector(req, ip)
    if (browserId === null) {
      return empty(404, NO_STORE)
    }
    const query = TableSocketQuerySchema.safeParse(Object.fromEntries(url.searchParams))
    const data: TableSocketData = {
      place: null,
      code: url.pathname.slice(TABLE_SOCKET.length),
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
    const { page, as, game } = query
    let seat = table.seats.find(
      ({ owner }) => owner !== null && owner.browserId === browserId && owner.as === as,
    )
    if (seat === undefined) {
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
    const size = Buffer.byteLength(data)
    if (!acceptFrame(socket.data, size, Date.now())) {
      socket.close(1008, 'Frame rate exceeded')
      return
    }
    table.messages++
    table.bytes += size
    if (typeof data === 'string') {
      const command = readCommand(data)
      if (command === null) {
        this.unreadable(socket)
      } else if (command.type === 'close' && seat.number === HOST_SEAT) {
        hangUp(seat, 'left')
        this.end(table, 'host-closed', 'hostLeft')
      } else if (command.type !== 'close' && apply(table, seat, command)) {
        publish(table)
        if (command.type === 'start') {
          deal(table)
        }
      } else {
        // The page acted on an older table.
        sendTable(table, seat)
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
      this.awaitHost(table)
    }
    publish(table)
  }

  /** Ends every table before the server stops. */
  stop() {
    for (const table of [...this.tables.values()]) {
      this.end(table, 'shutdown', 'restart')
    }
  }

  private create(wanted: CreateTable, browserId: string, account: string | null): Table {
    const table = newTable(wanted, browserId, account)
    this.tables.set(table.code, table)
    this.awaitHost(table)
    this.timer ??= setInterval(() => this.pingAll(), PING_MS).unref()
    return table
  }

  private unreadable(socket: TableSocket) {
    this.close(socket)
    refuse(socket, 'protocol')
  }

  private awaitHost(table: Table) {
    clearTimeout(table.grace)
    table.grace = setTimeout(() => this.end(table, 'host-gone', 'hostLeft'), HOST_GRACE_MS)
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

  private end(table: Table, why: EndReason, reason: TableCloseReason) {
    if (!this.tables.delete(table.code)) {
      return
    }
    clearTimeout(table.grace)
    for (const seat of table.seats) {
      hangUp(seat, reason)
    }
    log.info('Table closed', {
      table: table.logId,
      reason: why,
      host: browserLogId(table.hostBrowserId),
      hostAccount: table.hostAccount ?? undefined,
      format: table.format,
      stage: table.stage,
      games: table.game,
      guests: table.guests,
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
  }
}

async function readCreate(req: Request): Promise<CreateTable | null> {
  const body = await readBounded(req, MAX_CREATE_BYTES)
  return body === null ? null : parseJson(CreateTableSchema, new TextDecoder().decode(body))
}

function readCommand(text: string): TableCommand | null {
  return parseJson(TableCommandSchema, text)
}

function parseJson<T>(schema: z.ZodType<T>, text: string): T | null {
  try {
    return schema.safeParse(JSON.parse(text)).data ?? null
  } catch {
    return null
  }
}
