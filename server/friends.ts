import type { Server, ServerWebSocket, WebSocketHandler } from 'bun'
import { createHash, randomBytes } from 'node:crypto'
import {
  readHostClose,
  type FriendHostClose,
  type FriendRelayEvent,
  type FriendRoom,
} from './contract/wire-schemas.ts'
import { cookie, empty, json, type Routes } from './platform/http.ts'
import { Logger } from './platform/log.ts'
import { InMemoryRateLimiter } from './platform/rate-limit.ts'

const INVITE_MS = 30 * 60_000
const IDLE_MS = 10 * 60_000
const PING_MS = 30_000
const MAX_ROOMS = 64
const MAX_FRAME_BYTES = 1024 * 1024
const SOCKET_PREFIX = '/api/friends/socket/'
const FRIEND_SESSION_COOKIE = 'friend_session'
const SESSION_TOKEN = /^[0-9a-f]{64}$/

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

export interface FriendSocketData {
  room: Room
  role: Role
  browserId: string
  account: string | null
  lastPong: number
  budgetStart: number
  messages: number
  bytes: number
}

const NO_STORE = { 'Cache-Control': 'no-store' }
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

function friendBrowserId(req: Request): string | null {
  const token = cookie(req, FRIEND_SESSION_COOKIE)
  return token !== undefined && SESSION_TOKEN.test(token) ? token : null
}

/** The cookie lets its browser take its table back, so the log carries only a hash of it. */
function browserLogId(browserId: string): string {
  return createHash('sha256').update(browserId).digest('hex').slice(0, 12)
}

/**
 * Packets are a kind byte, then a JSON control (0) or a game frame with its 32-bit round (1).
 * The relay reads where the table is from the control kind and the frame round, never more.
 */
const STAGE_CONTROL = /^\0\{"kind":"(loading|start|finished|vote|reset)"/
const STAGE_OF_CONTROL: Record<string, Stage> = {
  loading: 'loading',
  start: 'playing',
  finished: 'finished',
  vote: 'finished',
  reset: 'lobby',
}

function observe(room: Room, bytes: Buffer) {
  if (bytes[0] === 1 && bytes.byteLength >= 5) {
    room.games = Math.max(room.games, Math.min(bytes.readUInt32BE(1), 999))
    if (room.stage !== 'finished') {
      room.stage = 'playing'
    }
  } else if (bytes[0] === 0) {
    const kind = STAGE_CONTROL.exec(bytes.toString('latin1', 0, 24))?.[1]
    if (kind !== undefined) {
      room.stage = STAGE_OF_CONTROL[kind]!
    }
  }
}

export class FriendRelay {
  private readonly rooms = new Map<string, Room>()
  private readonly limiter = new InMemoryRateLimiter()
  private timer: ReturnType<typeof setInterval> | undefined

  private readonly origin: string
  private readonly originHost: string
  private readonly secureCookie: boolean

  constructor(origin: string) {
    const url = new URL(origin)
    this.origin = origin
    this.originHost = url.host
    this.secureCookie = url.protocol === 'https:'
  }

  available(req: Request, url: URL): boolean {
    const origin = req.headers.get('Origin')
    return origin === null ? url.host === this.originHost : origin === this.origin
  }

  routes(playerOf: PlayerOf = () => null): Routes {
    return {
      '/api/friends/status': {
        GET: ({ req, url }) => {
          if (!this.available(req, url)) {
            return empty(404, NO_STORE)
          }
          const headers = new Headers(NO_STORE)
          if (friendBrowserId(req) === null) {
            const token = randomBytes(32).toString('hex')
            const secure = this.secureCookie ? '; Secure' : ''
            headers.set(
              'Set-Cookie',
              `${FRIEND_SESSION_COOKIE}=${token}; Path=/api/friends; HttpOnly; SameSite=Lax${secure}`,
            )
          }
          return json({ enabled: true }, 200, headers)
        },
      },
      '/api/friends/rooms': {
        POST: ({ req, ip }) => {
          if (req.headers.get('Origin') !== this.origin) {
            return empty(403, NO_STORE)
          }
          const browserId = friendBrowserId(req)
          if (browserId === null) {
            return empty(401, NO_STORE)
          }
          if (
            !this.limiter.check(
              { key: `create:browser:${browserId}`, limit: 5, windowMs: 60_000 },
              { key: `create:ip:${ip}`, limit: 30, windowMs: 60_000 },
            )
          ) {
            return this.refuse(429, 'rate-limit')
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
    if (req.method !== 'GET' || req.headers.get('Origin') !== this.origin) {
      return empty(404, NO_STORE)
    }
    const browserId = friendBrowserId(req)
    if (
      browserId === null ||
      !this.limiter.check(
        { key: `socket:browser:${browserId}`, limit: 30, windowMs: 60_000 },
        { key: `socket:ip:${ip}`, limit: 300, windowMs: 60_000 },
      )
    ) {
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
            lastPong: now,
            budgetStart: now,
            messages: 0,
            bytes: 0,
          },
        })
      ) {
        return undefined
      }
    }
    return empty(404, NO_STORE)
  }

  readonly websocket: WebSocketHandler<FriendSocketData> = {
    maxPayloadLength: MAX_FRAME_BYTES,
    backpressureLimit: 2 * MAX_FRAME_BYTES,
    closeOnBackpressureLimit: true,
    idleTimeout: 90,
    sendPings: false,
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
          afterS: seconds(now - since),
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
      if (!this.acceptFrame(socket.data, bytes.byteLength, now)) {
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
        if (peer.sendBinary(bytes) === 0 && bytes.byteLength > 0) {
          peer.close(1013, 'Relay backpressure')
        }
      }
    },
    pong: (socket) => {
      socket.data.lastPong = Date.now()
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

  private acceptFrame(data: FriendSocketData, size: number, now: number): boolean {
    if (now - data.budgetStart >= 1000) {
      data.budgetStart = now
      data.messages = 0
      data.bytes = 0
    }
    data.messages++
    data.bytes += size
    return data.messages <= 240 && data.bytes <= 4 * MAX_FRAME_BYTES
  }

  private tick() {
    const now = Date.now()
    for (const room of this.rooms.values()) {
      this.expire(room, now)
      for (const socket of [room.host, room.guest]) {
        if (socket === null) {
          continue
        }
        if (now - socket.data.lastPong >= 2 * PING_MS) {
          socket.terminate()
        } else {
          socket.ping()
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

  /** Ends every open table before the server stops, so each is counted with its traffic. */
  stop() {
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
      durationS: seconds(Date.now() - room.createdAt),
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

function seconds(ms: number): number {
  return Math.max(0, Math.round(ms / 1000))
}
