/** Who may reach the private relays, and the limits every one of their connections keeps. */
import type { ServerWebSocket } from 'bun'
import { createHash, randomBytes } from 'node:crypto'
import type { z } from 'zod'
import { TableNameSchema } from '../contract/table-wire.ts'
import { cookie } from '../platform/http.ts'
import { InMemoryRateLimiter } from '../platform/rate-limit.ts'

export const PING_MS = 30_000
export const NO_STORE = { 'Cache-Control': 'no-store' }
const MAX_FRAME_BYTES = 1024 * 1024
const FRIEND_SESSION_COOKIE = 'friend_session'
const SESSION_TOKEN = /^[0-9a-f]{64}$/

export function parseRelayJson<T>(schema: z.ZodType<T>, text: string): T | null {
  try {
    return schema.safeParse(JSON.parse(text)).data ?? null
  } catch {
    return null
  }
}

export function uniquePlayerName(taken: ReadonlySet<string>, wanted: string): string {
  let name = wanted
  for (let number = 2; taken.has(name.toLowerCase()); number++) {
    const suffix = ` ${number}`
    name = wanted.slice(0, TableNameSchema.maxLength! - suffix.length).trimEnd() + suffix
  }
  return name
}

export const SOCKET_LIMITS = {
  maxPayloadLength: MAX_FRAME_BYTES,
  backpressureLimit: 2 * MAX_FRAME_BYTES,
  closeOnBackpressureLimit: true,
  idleTimeout: 90,
  sendPings: false,
}

/** What a connection has used of its limits. */
export interface SocketUse {
  lastPong: number
  budgetStart: number
  messages: number
  bytes: number
}

export function socketUse(now: number): SocketUse {
  return { lastPong: now, budgetStart: now, messages: 0, bytes: 0 }
}

export function acceptFrame(data: SocketUse, size: number, now: number): boolean {
  if (now - data.budgetStart >= 1000) {
    data.budgetStart = now
    data.messages = 0
    data.bytes = 0
  }
  data.messages++
  data.bytes += size
  return data.messages <= 240 && data.bytes <= 4 * MAX_FRAME_BYTES
}

/** Pings a connection, or drops it when two pings went unanswered. */
export function ping(socket: ServerWebSocket<SocketUse>, now: number) {
  if (now - socket.data.lastPong >= 2 * PING_MS) {
    socket.terminate()
  } else {
    socket.ping()
  }
}

/** Closes a connection that cannot keep up, because a missing message would go unnoticed. */
export function sendOrClose(socket: ServerWebSocket<SocketUse>, data: string | Uint8Array) {
  if (socket.send(data) === 0 && data.length > 0) {
    socket.close(1013, 'Relay backpressure')
  }
}

/** The cookie lets its browser take its table back, so the log carries only a hash of it. */
export function browserLogId(browserId: string): string {
  return createHash('sha256').update(browserId).digest('hex').slice(0, 12)
}

export function secondsSince(start: number, now = Date.now()): number {
  return Math.max(0, Math.round((now - start) / 1000))
}

export class FriendAccess {
  private readonly limiter = new InMemoryRateLimiter()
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

  browserId(req: Request): string | null {
    const token = cookie(req, FRIEND_SESSION_COOKIE)
    return token !== undefined && SESSION_TOKEN.test(token) ? token : null
  }

  newSessionCookie(): string {
    const token = randomBytes(32).toString('hex')
    const secure = this.secureCookie ? '; Secure' : ''
    return `${FRIEND_SESSION_COOKIE}=${token}; Path=/api/friends; HttpOnly; SameSite=Lax${secure}`
  }

  /** The browser that may create a table now, or the status that refuses it. */
  creator(req: Request, ip: string): string | 401 | 403 | 429 {
    if (req.headers.get('Origin') !== this.origin) {
      return 403
    }
    const browserId = this.browserId(req)
    if (browserId === null) {
      return 401
    }
    return this.limiter.check(
      { key: `create:browser:${browserId}`, limit: 5, windowMs: 60_000 },
      { key: `create:ip:${ip}`, limit: 30, windowMs: 60_000 },
    )
      ? browserId
      : 429
  }

  /** The browser that may open a socket now. */
  connector(req: Request, ip: string): string | null {
    if (req.method !== 'GET' || req.headers.get('Origin') !== this.origin) {
      return null
    }
    const browserId = this.browserId(req)
    return browserId !== null &&
      this.limiter.check(
        { key: `socket:browser:${browserId}`, limit: 30, windowMs: 60_000 },
        { key: `socket:ip:${ip}`, limit: 300, windowMs: 60_000 },
      )
      ? browserId
      : null
  }
}
