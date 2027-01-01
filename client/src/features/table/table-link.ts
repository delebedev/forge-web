/** Socket for draft pod duels and tables opened by older pages. */
import { deviceClass } from '@engine/worker/browser-runtime'
import {
  TABLE_SOCKET,
  TABLE_VERSION,
  TableEventSchema,
  tableCloseReason,
  type TableCloseReason,
  type TableCommand,
} from '@contract/table-wire'
import { ReturnCheck, triesEvery } from './relay-return'
import {
  newRelayPageId,
  readTablePacket,
  tablePacketBytes,
  type TableLinkHandlers,
  type TablePacket,
} from './table-packet'
export { newRelayPageId, readTablePacket, tablePacketBytes, type TablePacket } from './table-packet'

const RETRY_EVERY_MS = 2_000
const MAX_TRIES = triesEvery(RETRY_EVERY_MS)
/** Fits no game, so it changes nothing and the relay answers with the table. */
const ASK: TableCommand = { type: 'stop', game: 0xffffffff }
/** A reloaded host page can arrive before the relay has seen the old one go. */
const HOSTING_RETRIES = 3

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
    () => this.rejoin(),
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
    if (code === 1012) {
      this.on.handover?.()
    }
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

  rejoin(): void {
    clearTimeout(this.retry)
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
  send(seat: number, packet: TablePacket): boolean {
    return this.write(tablePacketBytes(seat, packet))
  }

  private write(data: string | Uint8Array<ArrayBuffer>): boolean {
    if (this.socket?.readyState !== WebSocket.OPEN) {
      return false
    }
    this.socket.send(data)
    return true
  }

  close(): void {
    clearTimeout(this.retry)
    this.returned.stop()
    const socket = this.socket
    this.socket = undefined
    socket?.close(1000)
  }
}
