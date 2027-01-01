import {
  FORWARD_CODE_LENGTH,
  FORWARD_HOST,
  FORWARD_SOCKET,
  ForwardEventSchema,
  forwardPacket,
  readForwardPacket,
  type ForwardRequest,
} from '@contract/forward-wire'
import { tableCloseReason, type TableCloseReason } from '@contract/table-wire'
import type { TableLinkEnd } from './session'
import { ReturnCheck, triesEvery } from './relay-return'

const FIRST_RETRY_MS = 300
const RETRY_MS = 3_000
const MAX_TRIES = triesEvery(RETRY_MS)
const HANDSHAKE_MS = 12_000
const BUFFER_LIMIT = 2 * 1024 * 1024

function hex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

/** Only the address goes in an invite. The host keeps the proof needed to register it again. */
export async function newForwardIdentity() {
  const secret = hex(crypto.getRandomValues(new Uint8Array(32)))
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret))
  return { code: hex(new Uint8Array(hash)).slice(0, FORWARD_CODE_LENGTH), secret }
}

export interface ForwardHandlers {
  ready(): void
  joined(peer: number): void
  left(peer: number): void
  packet(peer: number, data: Uint8Array<ArrayBuffer>): void
  retrying(hostUnavailable: boolean): void
  handover?(): void
  over(reason: TableLinkEnd): void
}

/** A single connection to the forwarding service. Each guest gets a fresh route on every
 * connection, even when the host is resuming that guest's seat. */
export class ForwardLink {
  private readonly on: ForwardHandlers
  private readonly register: ForwardRequest
  private socket?: WebSocket
  private readonly guests = new Set<number>()
  private ready = false
  private tries = 0
  private retry?: ReturnType<typeof setTimeout>
  private handshake?: ReturnType<typeof setTimeout>
  private readonly returned = new ReturnCheck(
    () => this.ready && this.request({ type: 'ping' }),
    () => this.reconnect(),
  )

  constructor(code: string, secret: string | undefined, on: ForwardHandlers) {
    this.on = on
    this.register = secret === undefined ? { type: 'join', code } : { type: 'host', code, secret }
  }

  open() {
    this.tries = 0
    this.returned.start()
    this.connect()
  }

  private connect() {
    const url = new URL(FORWARD_SOCKET, location.origin)
    url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
    const socket = new WebSocket(url)
    this.socket = socket
    this.handshake = setTimeout(() => this.reconnect(), HANDSHAKE_MS)
    socket.binaryType = 'arraybuffer'
    socket.onopen = () => {
      if (socket === this.socket) {
        this.request(this.register)
      }
    }
    socket.onmessage = ({ data }: MessageEvent<string | ArrayBuffer>) => {
      if (socket !== this.socket) {
        return
      }
      this.returned.heard()
      let event
      try {
        event =
          typeof data === 'string'
            ? ForwardEventSchema.parse(JSON.parse(data))
            : readForwardPacket(new Uint8Array(data))
      } catch {
        this.reconnect('protocol')
        return
      }
      if ('data' in event) {
        this.on.packet(event.peer, event.data)
        return
      }
      switch (event.type) {
        case 'ready':
          clearTimeout(this.handshake)
          this.ready = true
          this.tries = 0
          this.on.ready()
          break
        case 'joined':
          this.guests.add(event.peer)
          this.on.joined(event.peer)
          break
        case 'left':
          this.guests.delete(event.peer)
          this.on.left(event.peer)
          break
        case 'pong':
          break
      }
    }
    socket.onclose = ({ code, reason }) => {
      if (socket === this.socket) {
        if (code === 1012) {
          this.on.handover?.()
        }
        // A busy relay can also close with 1013. Only this reply identifies an absent host.
        const hostUnavailable =
          this.register.type === 'join' && code === 1013 && reason === 'Host unavailable'
        const reasonCode = tableCloseReason(code)
        this.reconnect(reasonCode === 'restart' ? undefined : reasonCode, hostUnavailable)
      }
    }
  }

  private reconnect(reason?: TableCloseReason, hostUnavailable = false) {
    const lost = Array.from(this.guests)
    this.close()
    for (const peer of lost) {
      this.on.left(peer)
    }
    if (reason || ++this.tries > MAX_TRIES) {
      this.on.over(reason ?? (hostUnavailable ? 'hostUnavailable' : 'lost'))
      return
    }
    this.retry = setTimeout(() => this.connect(), this.tries === 1 ? FIRST_RETRY_MS : RETRY_MS)
    this.returned.start()
    this.on.retrying(hostUnavailable)
  }

  private request(request: ForwardRequest): boolean {
    if (this.socket?.readyState !== WebSocket.OPEN) {
      return false
    }
    this.socket.send(JSON.stringify(request))
    return true
  }

  send(peer: number, data: Uint8Array<ArrayBuffer>): boolean {
    if (
      !this.ready ||
      this.socket?.readyState !== WebSocket.OPEN ||
      (peer !== FORWARD_HOST && !this.guests.has(peer))
    ) {
      return false
    }
    if (this.socket.bufferedAmount > BUFFER_LIMIT) {
      this.reconnect()
      return false
    }
    this.socket.send(forwardPacket(peer, data))
    return true
  }

  drop(peer: number, reason: TableCloseReason) {
    if (this.guests.has(peer)) {
      this.request({ type: 'drop', peer, reason })
    }
  }

  close() {
    clearTimeout(this.handshake)
    clearTimeout(this.retry)
    this.returned.stop()
    const socket = this.socket
    this.socket = undefined
    this.ready = false
    this.guests.clear()
    socket?.close(1000)
  }
}
