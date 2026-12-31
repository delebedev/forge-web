/** One page's connection to its table on the relay: text to and from the relay, packets to and from the other pages. */
import { deviceClass } from '@engine/worker/browser-runtime'
import {
  TABLE_CONTROL,
  TABLE_FRAME,
  TABLE_FRAME_HEADER,
  TABLE_PACKET_HEADER,
  TABLE_SOCKET,
  TABLE_VERSION,
  TableEventSchema,
  tableCloseReason,
  TablePeerSchema,
  type TableCloseReason,
  type TableCommand,
  type TableEvent,
  type TablePeer,
} from '@contract/table-wire'
import { ReturnCheck, triesEvery } from './relay-return'

export type TablePacket = TablePeer | { kind: 'frame'; game: number; bytes: Uint8Array }

export function tablePacketBytes(seat: number, packet: TablePacket): Uint8Array<ArrayBuffer> {
  if (packet.kind === 'frame') {
    const data = new Uint8Array(TABLE_FRAME_HEADER + packet.bytes.length)
    data.set([seat, TABLE_FRAME])
    new DataView(data.buffer).setUint32(TABLE_PACKET_HEADER, packet.game)
    data.set(packet.bytes, TABLE_FRAME_HEADER)
    return data
  }
  const body = new TextEncoder().encode(JSON.stringify(packet))
  const data = new Uint8Array(TABLE_PACKET_HEADER + body.length)
  data.set([seat, TABLE_CONTROL])
  data.set(body, TABLE_PACKET_HEADER)
  return data
}

export function readTablePacket(data: ArrayBuffer): { seat: number; packet: TablePacket } {
  const bytes = new Uint8Array(data)
  const seat = bytes[0] ?? 0
  if (bytes[1] === TABLE_FRAME && bytes.length > TABLE_FRAME_HEADER) {
    const game = new DataView(data).getUint32(TABLE_PACKET_HEADER)
    return { seat, packet: { kind: 'frame', game, bytes: bytes.subarray(TABLE_FRAME_HEADER) } }
  }
  if (bytes[1] !== TABLE_CONTROL) {
    throw new Error('Unsupported table packet')
  }
  const body = new TextDecoder().decode(bytes.subarray(TABLE_PACKET_HEADER))
  return { seat, packet: TablePeerSchema.parse(JSON.parse(body)) }
}

const RETRY_EVERY_MS = 2_000
const MAX_TRIES = triesEvery(RETRY_EVERY_MS)
/** Fits no game, so it changes nothing and the relay answers with the table. */
const ASK: TableCommand = { type: 'stop', game: 0xffffffff }
/** A reloaded host page can arrive before the relay has seen the old one go. */
const HOSTING_RETRIES = 3

export interface TableLinkHandlers {
  event: (event: TableEvent) => void
  packet: (seat: number, packet: TablePacket) => void
  retrying: () => void
  over: (reason: TableCloseReason | 'lost') => void
}

export function newRelayPageId(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(8)), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('')
}

export class TableLink {
  private readonly url: URL
  private readonly on: TableLinkHandlers
  /** The game this page is still running; only a host has one. */
  private readonly game: () => number
  private socket?: WebSocket
  private retry?: ReturnType<typeof setTimeout>
  private tries = 0
  private hostingRefusals = 0
  private readonly returned = new ReturnCheck(
    () => {
      const open = this.socket?.readyState === WebSocket.OPEN
      this.command(ASK)
      return open
    },
    () => this.dropAsleep(),
  )

  constructor(
    code: string,
    as: number,
    game: () => number,
    on: TableLinkHandlers,
    page = newRelayPageId(),
  ) {
    this.on = on
    this.game = game
    this.url = new URL(TABLE_SOCKET + code, location.origin)
    this.url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
    this.url.search = new URLSearchParams({
      v: String(TABLE_VERSION),
      page,
      as: String(as),
      device: deviceClass(),
    }).toString()
  }

  open(): void {
    this.returned.start()
    this.connect()
  }

  private connect(): void {
    this.url.searchParams.set('game', String(this.game()))
    const socket = new WebSocket(this.url)
    this.socket = socket
    socket.binaryType = 'arraybuffer'
    socket.onmessage = ({ data }: MessageEvent<string | ArrayBuffer>) => {
      if (socket !== this.socket) {
        return
      }
      this.tries = 0
      this.returned.heard()
      try {
        if (typeof data === 'string') {
          this.on.event(TableEventSchema.parse(JSON.parse(data)))
        } else {
          const { seat, packet } = readTablePacket(data)
          this.on.packet(seat, packet)
        }
      } catch {
        this.end('protocol')
      }
    }
    socket.onclose = ({ code }) => {
      if (socket === this.socket) {
        this.dropped(code)
      }
    }
  }

  private dropped(code: number): void {
    this.returned.heard()
    const reason = tableCloseReason(code)
    if (reason === 'hosting' && this.hostingRefusals < HOSTING_RETRIES) {
      this.hostingRefusals++
      this.retry = setTimeout(() => this.connect(), 700)
      return
    }
    if (reason) {
      this.end(reason)
      return
    }
    if (++this.tries > MAX_TRIES) {
      this.end('lost')
      return
    }
    this.on.retrying()
    this.retry = setTimeout(() => this.connect(), this.tries === 1 ? 300 : RETRY_EVERY_MS)
  }

  private dropAsleep(): void {
    const socket = this.socket
    this.socket = undefined
    socket?.close(1000)
    this.dropped(1006)
  }

  private end(reason: TableCloseReason | 'lost'): void {
    this.close()
    this.on.over(reason)
  }

  command(command: TableCommand): void {
    this.write(JSON.stringify(command))
  }

  /** To the page in `seat`. A guest's packets always reach the host. */
  send(seat: number, packet: TablePacket): void {
    this.write(tablePacketBytes(seat, packet))
  }

  private write(data: string | Uint8Array<ArrayBuffer>): void {
    if (this.socket?.readyState === WebSocket.OPEN) {
      this.socket.send(data)
    }
  }

  close(): void {
    clearTimeout(this.retry)
    this.returned.stop()
    const socket = this.socket
    this.socket = undefined
    socket?.close(1000)
  }
}
