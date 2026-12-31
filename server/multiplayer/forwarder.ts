/** Each address names one host connection. The host keeps all table state, including who may
 * sit down. Losing this map forces a fresh registration and a new link for each guest. */
import type { Server, ServerWebSocket } from 'bun'
import { createHash } from 'node:crypto'
import {
  FORWARD_CODE_LENGTH,
  FORWARD_HOST,
  ForwardRequestSchema,
  stampPeer,
  readForwardPacket,
  type ForwardEvent,
} from '../contract/forward-wire.ts'
import { TABLE_CLOSE } from '../contract/table-wire.ts'
import { empty } from '../platform/http.ts'
import {
  acceptFrame,
  NO_STORE,
  parseRelayJson,
  ping,
  PING_MS,
  sendOrClose,
  socketUse,
  type FriendAccess,
  type SocketUse,
} from './access.ts'
import { pauseSocket } from './handover.ts'

const MAX_HOSTS = 64
/** A returning page may arrive before the old one has disconnected. */
const MAX_LINKS_PER_HOST = 8
const MAX_PENDING = 128
const MAX_CONTROL = 256

interface Channel {
  code: string
  host: ForwardSocket
  guests: Map<number, ForwardSocket>
  next: number
}

interface ForwardData extends SocketUse {
  forward: true
  browser: string
  route?: { channel: Channel; peer: number }
}
export type ForwardSocket = ServerWebSocket<ForwardData>

function tell(socket: ForwardSocket, event: ForwardEvent) {
  sendOrClose(socket, JSON.stringify(event))
}

export class Forwarder {
  private readonly channels = new Map<string, Channel>()
  private readonly pending = new Set<ForwardSocket>()
  private readonly timer = setInterval(() => this.check(), PING_MS).unref()
  private readonly access: FriendAccess

  constructor(access: FriendAccess) {
    this.access = access
  }

  upgrade(req: Request, server: Server<ForwardData>, ip: string) {
    const browser = this.access.connector(req, ip)
    if (!browser || this.pending.size >= MAX_PENDING) {
      return empty(404, NO_STORE)
    }
    const data: ForwardData = { forward: true, browser, ...socketUse(Date.now()) }
    return server.upgrade(req, { headers: NO_STORE, data }) ? undefined : empty(404, NO_STORE)
  }

  open(socket: ForwardSocket) {
    this.pending.add(socket)
  }

  message(socket: ForwardSocket, data: string | Uint8Array) {
    if (!acceptFrame(socket.data, data.length, Date.now())) {
      return socket.close(1008, 'Rate limit')
    }
    const route = socket.data.route
    if (typeof data !== 'string') {
      if (!route) {
        return socket.close(TABLE_CLOSE.protocol)
      }
      const { channel, peer } = route
      let packet
      try {
        packet = readForwardPacket(data)
      } catch {
        return socket.close(TABLE_CLOSE.protocol)
      }
      // A guest may address only the host. Never recycle a disconnected peer's number.
      if (peer !== FORWARD_HOST && packet.peer !== FORWARD_HOST) {
        return socket.close(TABLE_CLOSE.protocol)
      }
      const recipient = peer === FORWARD_HOST ? channel.guests.get(packet.peer) : channel.host
      if (recipient) {
        stampPeer(data, peer)
        sendOrClose(recipient, data)
      }
      return
    }

    const request = data.length <= MAX_CONTROL && parseRelayJson(ForwardRequestSchema, data)
    if (!request) {
      return socket.close(TABLE_CLOSE.protocol)
    }
    if (!route && this.pending.delete(socket)) {
      if (request.type === 'host') {
        return this.register(socket, request.code, request.secret)
      }
      if (request.type === 'join') {
        return this.join(socket, request.code)
      }
    }
    if (route && request.type === 'ping') {
      return tell(socket, { type: 'pong' })
    }
    if (route?.peer === FORWARD_HOST && request.type === 'drop') {
      const guest = route.channel.guests.get(request.peer)
      if (guest) {
        this.close(guest)
        guest.close(TABLE_CLOSE[request.reason])
      }
      return
    }
    socket.close(TABLE_CLOSE.protocol)
  }

  private register(socket: ForwardSocket, code: string, secret: string) {
    const address = createHash('sha256').update(secret).digest('hex').slice(0, FORWARD_CODE_LENGTH)
    if (code !== address) {
      return socket.close(TABLE_CLOSE.protocol)
    }
    const previous = this.channels.get(code)
    if (!previous && this.channels.size >= MAX_HOSTS) {
      return socket.close(1013, 'Capacity')
    }
    for (const channel of this.channels.values()) {
      if (channel !== previous && channel.host.data.browser === socket.data.browser) {
        return socket.close(TABLE_CLOSE.hosting)
      }
    }
    if (previous) {
      // Successful proof permits a reload even when the old connection still looks alive.
      this.close(previous.host)
      previous.host.close(TABLE_CLOSE.hosting)
    }
    const channel: Channel = { code, host: socket, guests: new Map(), next: 1 }
    this.channels.set(code, channel)
    socket.data.route = { channel, peer: FORWARD_HOST }
    tell(socket, { type: 'ready' })
  }

  private join(socket: ForwardSocket, code: string) {
    const channel = this.channels.get(code)
    if (!channel) {
      // The host may be restoring after a restart. A missing registration is temporary.
      return socket.close(1013, 'Host unavailable')
    }
    if (channel.guests.size >= MAX_LINKS_PER_HOST) {
      return socket.close(TABLE_CLOSE.full)
    }
    const peer = channel.next++
    channel.guests.set(peer, socket)
    socket.data.route = { channel, peer }
    tell(channel.host, { type: 'joined', peer })
    tell(socket, { type: 'ready' })
  }

  close(socket: ForwardSocket) {
    this.pending.delete(socket)
    const route = socket.data.route
    if (!route) {
      return
    }
    socket.data.route = undefined
    const { channel, peer } = route
    if (peer === FORWARD_HOST) {
      this.channels.delete(channel.code)
      for (const guest of channel.guests.values()) {
        guest.data.route = undefined
        guest.close(1013, 'Host unavailable')
      }
      channel.guests.clear()
    } else {
      channel.guests.delete(peer)
      tell(channel.host, { type: 'left', peer })
    }
  }

  private check() {
    const now = Date.now()
    for (const socket of this.pending) {
      if (now - socket.data.budgetStart >= PING_MS) {
        socket.close(TABLE_CLOSE.protocol)
      }
    }
    for (const channel of this.channels.values()) {
      ping(channel.host, now)
      for (const guest of channel.guests.values()) {
        ping(guest, now)
      }
    }
  }

  stop() {
    clearInterval(this.timer)
    for (const socket of this.pending) {
      pauseSocket(socket)
    }
    for (const channel of this.channels.values()) {
      for (const guest of channel.guests.values()) {
        pauseSocket(guest)
      }
      pauseSocket(channel.host)
    }
  }
}
