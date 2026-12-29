import type { Server, ServerWebSocket, WebSocketHandler } from 'bun'
import { randomBytes } from 'node:crypto'
import {
  friendPacketStage,
  readHostClose,
  type FriendHostClose,
  type FriendRelayEvent,
  type FriendRoom,
} from './contract/wire-schemas.ts'
import {
  acceptFrame,
  browserLogId,
  FriendAccess,
  NO_STORE,
  ping,
  PING_MS,
  secondsSince,
  sendOrClose,
  socketUse,
  type SocketUse,
} from './friend-access.ts'
import { Handover } from './handover.ts'
import { empty, json, type Routes } from './platform/http.ts'
import { Logger } from './platform/log.ts'
import { PodRelay } from './pods.ts'
import { TableRelay } from './tables.ts'

const INVITE_MS = 30 * 60_000
const IDLE_MS = 10 * 60_000
const MAX_ROOMS = 64
const SOCKET_PREFIX = '/api/friends/socket/'

type Role = 'host' | 'guest'
type EndReason = 'host-left' | 'guest-gone' | 'idle' | 'invite-expired' | 'replaced' | 'shutdown'
type Socket = ServerWebSocket<FriendSocketData>
type Stage = FriendHostClose['stage']
/** The signed-in account behind a request, if any. */
export type PlayerOf = (req: Request) => string | null

interface Room {
  code: string
  logId: string
  createdAt: number
  joins: number
  messages: number
  bytes: number
  hostBrowserId: string
  guestBrowserId: string | null
  hostAccount: string | null
  guestAccount: string | null
  stage: Stage
  games: number
  host: Socket | null
  guest: Socket | null
  expiresAt: number
  lastTraffic: number
  guestLeftAt: number | null
}

export interface FriendSocketData extends SocketUse {
  room: Room
  role: Role
  browserId: string
  account: string | null
}

/**
 * Anonymous table lifecycle for usage counts. `table` is a random id that exists only for log
 * correlation; lines never carry invite codes, socket paths, cookies or client addresses. `host`
 * and `guest` are a one-way hash of each browser's relay cookie, so a returning browser counts
 * once; `hostAccount` and `guestAccount` are the signed-in account's id, as error reports carry it.
 */
const log = new Logger('forge.web.server.friends.FriendRelay')

function control(socket: Socket, event: FriendRelayEvent) {
  socket.sendText(JSON.stringify(event))
}

/**
 * A game frame means a game started; a frame after a `vote` or `finished` reading belongs to the
 * game that ended, so the table stays finished.
 */
function observe(room: Room, bytes: Uint8Array) {
  const { round, stage } = friendPacketStage(bytes)
  if (round !== undefined) {
    room.games = Math.max(room.games, Math.min(round, 999))
    if (room.stage !== 'finished') {
      room.stage = 'playing'
    }
  } else if (stage !== undefined) {
    room.stage = stage
  }
}

export class FriendRelay {
  private readonly rooms = new Map<string, Room>()
  private timer: ReturnType<typeof setInterval> | undefined

  /** Tables for up to four people, beside the two-player rooms. */
  readonly tables: TableRelay
  readonly pods: PodRelay
  readonly handover: Handover
  private readonly access: FriendAccess

  constructor(origin: string, tablesFile: string | null = null) {
    this.access = new FriendAccess(origin)
    this.handover = new Handover(tablesFile)
    this.tables = new TableRelay(this.access, this.handover)
    this.pods = new PodRelay(this.access, this.tables, this.handover)
    this.handover.start(({ tables, pods }) => {
      this.tables.restore(tables)
      this.pods.restore(pods)
    })
  }

  available(req: Request, url: URL): boolean {
    return this.access.available(req, url)
  }

  routes(playerOf: PlayerOf = () => null): Routes {
    return {
      '/api/friends/status': {
        GET: ({ req, url }) => {
          if (!this.available(req, url)) {
            return empty(404, NO_STORE)
          }
          const headers = new Headers(NO_STORE)
          if (this.access.browserId(req) === null) {
            headers.set('Set-Cookie', this.access.newSessionCookie())
          }
          return json({ enabled: true }, 200, headers)
        },
      },
      '/api/friends/rooms': {
        POST: ({ req, ip }) => {
          const browserId = this.access.creator(req, ip)
          if (browserId === 429) {
            return this.refuse(429, 'rate-limit')
          }
          if (typeof browserId === 'number') {
            return empty(browserId, NO_STORE)
          }
          const now = Date.now()
          for (const room of this.rooms.values()) {
            this.expire(room, now)
            if (room.hostBrowserId !== browserId || !this.rooms.has(room.code)) {
              continue
            }
            if (room.host !== null) {
              return this.refuse(409, 'host-busy')
            }
            this.end(room, 'replaced')
          }
          if (this.rooms.size >= MAX_ROOMS) {
            return this.refuse(503, 'capacity')
          }
          const code = crypto.randomUUID().replaceAll('-', '')
          const expiresAt = now + INVITE_MS
          const room: Room = {
            code,
            logId: randomBytes(4).toString('hex'),
            createdAt: now,
            joins: 0,
            messages: 0,
            bytes: 0,
            hostBrowserId: browserId,
            guestBrowserId: null,
            hostAccount: playerOf(req),
            guestAccount: null,
            stage: 'lobby',
            games: 0,
            host: null,
            guest: null,
            expiresAt,
            lastTraffic: now,
            guestLeftAt: null,
          }
          this.rooms.set(code, room)
          log.info('Table created', {
            table: room.logId,
            host: browserLogId(browserId),
            hostAccount: room.hostAccount ?? undefined,
            ...this.counts(),
          })
          this.timer ??= setInterval(() => this.tick(), PING_MS).unref()
          const invite: FriendRoom = { code, expiresAt }
          return json(invite, 201, NO_STORE)
        },
      },
      ...this.tables.routes(playerOf),
      ...this.pods.routes(),
    }
  }

  matches(url: URL): boolean {
    return url.pathname.startsWith(SOCKET_PREFIX)
  }

  upgrade(
    req: Request,
    url: URL,
    server: Server<FriendSocketData>,
    ip: string,
    account: string | null = null,
  ): Response | undefined {
    const browserId = this.access.connector(req, ip)
    if (browserId === null) {
      return empty(404, NO_STORE)
    }
    const code = url.pathname.slice(SOCKET_PREFIX.length)
    const room = this.rooms.get(code)
    const now = Date.now()
    if (room !== undefined) {
      const role = this.availableRole(room, browserId, now)
      if (
        role !== null &&
        server.upgrade(req, {
          headers: NO_STORE,
          data: {
            room,
            role,
            browserId,
            account,
            ...socketUse(now),
          },
        })
      ) {
        return undefined
      }
    }
    return empty(404, NO_STORE)
  }

  readonly websocket: WebSocketHandler<FriendSocketData> = {
    open: (socket) => {
      const { room, role, browserId, account } = socket.data
      const now = Date.now()
      if (this.availableRole(room, browserId, now) !== role) {
        socket.close(4002, 'Room unavailable')
        return
      }
      room[role] = socket
      control(socket, { type: 'ready', role })
      if (role === 'guest' && room.host !== null) {
        const since = room.guestLeftAt ?? room.createdAt
        room.guestBrowserId = browserId
        room.guestAccount = account
        room.guestLeftAt = null
        room.lastTraffic = now
        room.joins++
        log.info('Guest joined', {
          table: room.logId,
          ...this.players(room),
          rejoin: room.joins > 1,
          afterS: secondsSince(since, now),
          ...this.counts(),
        })
        control(socket, { type: 'peer-joined' })
        control(room.host, { type: 'peer-joined' })
      }
    },
    message: (socket, bytes) => {
      const { room, role } = socket.data
      if (room[role] !== socket) {
        return
      }
      if (typeof bytes === 'string') {
        socket.close(1003, 'Binary messages only')
        return
      }
      const now = Date.now()
      if (!acceptFrame(socket.data, bytes.byteLength, now)) {
        socket.close(1008, 'Frame rate exceeded')
        return
      }
      room.messages++
      room.bytes += bytes.byteLength
      observe(room, bytes)
      this.expire(room, now)
      const peer = role === 'host' ? room.guest : room.host
      if (peer !== null && peer.readyState === WebSocket.OPEN) {
        room.lastTraffic = now
        sendOrClose(peer, bytes)
      }
    },
    close: (socket, code, reason) => {
      const { room, role } = socket.data
      if (room[role] !== socket) {
        return
      }
      room[role] = null
      if (role === 'host') {
        this.end(room, 'host-left', 4001, 'Host left', readHostClose(code, reason))
      } else {
        room.guestLeftAt = Date.now()
        if (room.host !== null) {
          control(room.host, { type: 'peer-left' })
        }
      }
    },
  }

  private availableRole(room: Room, browserId: string, now: number): Role | null {
    if (!this.rooms.has(room.code)) {
      return null
    }
    this.expire(room, now)
    if (!this.rooms.has(room.code)) {
      return null
    }
    if (browserId === room.hostBrowserId) {
      return room.host === null ? 'host' : null
    }
    if (room.host?.readyState !== WebSocket.OPEN || room.guest !== null) {
      return null
    }
    if (
      room.guestBrowserId === null ||
      (room.guestBrowserId === browserId &&
        room.guestLeftAt !== null &&
        now - room.guestLeftAt < IDLE_MS)
    ) {
      return 'guest'
    }
    return null
  }

  private tick() {
    const now = Date.now()
    for (const room of this.rooms.values()) {
      this.expire(room, now)
      for (const socket of [room.host, room.guest]) {
        if (socket !== null) {
          ping(socket, now)
        }
      }
    }
  }

  private expire(room: Room, now: number) {
    if (room.guestBrowserId === null) {
      if (now >= room.expiresAt) {
        this.end(room, 'invite-expired')
      }
      return
    }
    const leftAt = room.guestLeftAt
    if (leftAt !== null) {
      if (now >= leftAt + 2 * IDLE_MS) {
        this.end(room, 'guest-gone')
      } else if (
        room.host !== null &&
        room.lastTraffic < leftAt + IDLE_MS &&
        now >= leftAt + IDLE_MS
      ) {
        room.lastTraffic = now
        control(room.host, { type: 'guest-expired' })
      }
    } else if (now - room.lastTraffic >= IDLE_MS) {
      this.end(room, 'idle')
    }
  }

  /** Ends every room before the server stops, so each is counted with its traffic. Tables and pods pause. */
  stop() {
    if (this.handover.stopping) {
      return
    }
    const saved = this.handover.save(() => ({ tables: this.tables.kept(), pods: this.pods.kept() }))
    const stages = this.pods.stages()
    // A game of a pod ends first, so that its players see their pod again before that pauses.
    this.tables.stop(saved)
    this.pods.stop(saved, stages)
    for (const room of [...this.rooms.values()]) {
      this.end(room, 'shutdown', 4003, 'Server restarting')
    }
  }

  private refuse(status: 409 | 429 | 503, reason: string) {
    log.info('Table refused', { status, reason, ...this.counts() })
    return empty(status, NO_STORE)
  }

  private counts() {
    let withGuest = 0
    for (const room of this.rooms.values()) {
      if (room.guest !== null) {
        withGuest++
      }
    }
    return { open: this.rooms.size, withGuest }
  }

  private players(room: Room) {
    return {
      host: browserLogId(room.hostBrowserId),
      hostAccount: room.hostAccount ?? undefined,
      guest: room.guestBrowserId === null ? undefined : browserLogId(room.guestBrowserId),
      guestAccount: room.guestAccount ?? undefined,
    }
  }

  private end(
    room: Room,
    why: EndReason,
    code = 4002,
    reason = 'Room expired',
    said?: FriendHostClose,
  ) {
    if (!this.rooms.delete(room.code)) {
      return
    }
    const { host, guest } = room
    room.host = null
    room.guest = null
    host?.close(code, reason)
    guest?.close(code, reason)
    log.info('Table ended', {
      table: room.logId,
      reason: why,
      ...this.players(room),
      // The host's own close says where its table was; otherwise the relay's reading of its packets.
      ...(said ?? { stage: room.stage, games: room.games }),
      stageFrom: said ? 'host' : 'relay',
      durationS: secondsSince(room.createdAt),
      guestJoined: room.joins > 0,
      rejoins: Math.max(0, room.joins - 1),
      messages: room.messages,
      bytes: room.bytes,
      ...this.counts(),
    })
    if (this.rooms.size === 0) {
      clearInterval(this.timer)
      this.timer = undefined
    }
  }
}
