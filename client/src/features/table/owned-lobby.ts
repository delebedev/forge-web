/** A host accepts commands from the seat attached to each connection. Only the host sees a deal. */
import { FORWARD_HOST } from '@contract/forward-wire'
import {
  applyLobby,
  blank,
  HOST_SEAT,
  lobbyDeal,
  lobbyView,
  uniqueName,
} from '@contract/table-lobby'
import { TableCommandSchema, type TableCloseReason, type TableCommand } from '@contract/table-wire'
import type { ForwardLink } from './forward-link'
import { Ticket, type GuestTicket, type OwnedTable, type Seat } from './owned-save'
import {
  readTablePacket,
  tablePacketBytes,
  type TableLinkHandlers,
  type TablePacket,
} from './table-packet'

const MAX_REQUESTS = 256
const HELLO_MS = 12000
const LOBBY = 0

/** Seat numbers start at one. A zero byte introduces a lobby message. */
export function lobbyBytes(message: unknown) {
  return new TextEncoder().encode('\0' + JSON.stringify(message))
}

export function readLobby(bytes: Uint8Array): unknown {
  return JSON.parse(new TextDecoder().decode(bytes.subarray(1)))
}

type Channel = Pick<ForwardLink, 'drop' | 'send'>
interface HostActions extends Pick<TableLinkHandlers, 'event' | 'packet'> {
  save(): boolean
  forgetGame(): void
}

export class OwnedLobby {
  private readonly table: OwnedTable['lobby']
  private readonly link: Channel
  private readonly on: HostActions
  private readonly waiting = new Map<number, ReturnType<typeof setTimeout>>()
  private readonly returning = new Map<number, GuestTicket>()
  private readonly requests = new Map<number, { peer: number; id: number }>()
  private requestId = 0
  private restoring: boolean
  private opened = false
  private nearby = false

  constructor(table: OwnedTable['lobby'], link: Channel, on: HostActions) {
    this.table = table
    this.link = link
    this.on = on
    this.restoring = table.stage === 'playing'
    const host = table.seats[0]!
    host.socket = FORWARD_HOST
    host.link++
  }

  ready() {
    const first = !this.opened
    this.opened = true
    this.publish()
    if (first && this.table.stage !== 'lobby') {
      this.on.event({ ...lobbyDeal(this.table), ...(this.restoring && { resume: true }) })
    }
  }

  joined(peer: number) {
    this.waiting.set(
      peer,
      setTimeout(() => this.reject(peer, 'protocol'), HELLO_MS),
    )
  }

  left(peer: number) {
    clearTimeout(this.waiting.get(peer))
    this.waiting.delete(peer)
    this.returning.delete(peer)
    for (const [id, request] of this.requests) {
      if (request.peer === peer) {
        this.requests.delete(id)
      }
    }
    const seat = this.table.seats.find((s) => s.socket === peer)
    if (seat) {
      seat.socket = null
      this.publish()
    }
  }

  close(permanent: boolean) {
    for (const timer of this.waiting.values()) {
      clearTimeout(timer)
    }
    if (permanent) {
      for (const peer of [...this.waiting.keys(), ...this.returning.keys()]) {
        this.link.drop(peer, 'hostLeft')
      }
      for (const seat of this.table.seats) {
        if (seat.socket) {
          this.link.drop(seat.socket, 'hostLeft')
        }
      }
    }
  }

  private reject(peer: number, reason: TableCloseReason) {
    this.link.drop(peer, reason)
    this.left(peer)
  }

  private readonly hangUp = (seat: Seat, reason: TableCloseReason) => {
    const peer = seat.socket
    if (peer) {
      seat.socket = null
      this.reject(peer, reason)
    }
  }

  returningKey(number: number, game: number) {
    const seat = this.table.seats[number - 1]
    if (
      !this.restoring &&
      this.table.stage === 'playing' &&
      this.table.game === game &&
      seat?.kind === 'person' &&
      !seat.left &&
      seat.socket === null
    ) {
      return seat.owner
    }
    return undefined
  }

  /** Both scanned descriptions already proved possession of this ticket. */
  resume(peer: number, credential: string) {
    this.claim(peer, { credential, confirmed: true })
  }

  private claim(peer: number, ticket: GuestTicket) {
    const table = this.table
    let seat = table.seats.find((s) => s.owner === ticket.credential)
    if (!seat) {
      if (ticket.confirmed) {
        return this.reject(peer, 'removed')
      }
      if (table.stage !== 'lobby') {
        return this.reject(peer, 'started')
      }
      seat = table.seats.find((s) => s.kind === 'open')
      if (!seat) {
        return this.reject(peer, 'full')
      }
      Object.assign(seat, blank('person'), { owner: ticket.credential })
      seat.name = uniqueName(table, seat, `Player ${seat.number}`)
    }
    this.hangUp(seat, 'elsewhere')
    seat.socket = peer
    seat.link++
    if (this.on.save()) {
      this.publish()
    }
  }

  allowNearby() {
    this.nearby = true
    for (const seat of this.table.seats) {
      if (seat.socket) {
        this.tell(seat)
      }
    }
  }

  canInvite() {
    return this.table.stage === 'lobby' && this.table.seats.some((seat) => seat.kind === 'open')
  }

  canConnect(peer: number) {
    return (
      this.nearby &&
      this.table.stage === 'lobby' &&
      this.table.seats.some(
        (seat) => seat.socket === peer && seat.number !== HOST_SEAT && !seat.left,
      )
    )
  }

  private tell(seat: Seat, startChanged = false) {
    const table = lobbyView(this.table, seat, startChanged)
    if (seat.number === HOST_SEAT) {
      this.on.event({ type: 'table', table })
    } else if (seat.socket) {
      this.link.send(seat.socket, lobbyBytes(this.nearby ? { ...table, nearby: true } : table))
    }
  }

  private publish() {
    this.table.groupStart =
      this.table.format === 'commander' && this.table.stage === 'lobby'
        ? crypto.randomUUID().replaceAll('-', '')
        : undefined
    // Each guest needs the new seat mapping before follow() sends their private game projection.
    for (const seat of this.table.seats) {
      if (seat.socket) {
        this.tell(seat)
      }
    }
    this.tell(this.table.seats[0]!)
  }

  command(command: TableCommand) {
    this.apply(this.table.seats[0]!, command)
  }

  private apply(seat: Seat, command: TableCommand) {
    if (command.type === 'close') {
      return
    }
    const wasPlaying = this.table.stage !== 'lobby'
    const resumed =
      this.restoring &&
      command.type === 'started' &&
      seat.number === HOST_SEAT &&
      command.game === this.table.game
    if (!resumed && !applyLobby(this.table, seat, command, this.hangUp)) {
      // The host may repeat its last result while a connection is returning.
      if (seat.number !== HOST_SEAT || command.type === 'start') {
        this.tell(
          seat,
          command.type === 'start' &&
            command.groupStart !== undefined &&
            command.groupStart !== this.table.groupStart,
        )
      }
      return
    }
    if (!this.on.save()) {
      return
    }
    const ended = wasPlaying && this.table.stage === 'lobby'
    if (ended) {
      this.on.forgetGame()
    }
    const releaseGuests = this.restoring && (resumed || ended)
    // A subscriber can echo 'started' synchronously on reconnect.
    if (releaseGuests) {
      this.restoring = false
    }
    this.publish()
    if (command.type === 'start') {
      this.on.event(lobbyDeal(this.table))
    }
    if (releaseGuests) {
      for (const [peer, ticket] of this.returning) {
        this.claim(peer, ticket)
      }
      this.returning.clear()
    }
  }

  receive(peer: number, data: Uint8Array<ArrayBuffer>) {
    if (peer === FORWARD_HOST) {
      return
    }
    try {
      if (this.waiting.has(peer)) {
        if (data[0] !== LOBBY) {
          return this.reject(peer, 'protocol')
        }
        const ticket = Ticket.parse(readLobby(data))
        clearTimeout(this.waiting.get(peer))
        this.waiting.delete(peer)
        if (this.restoring) {
          this.returning.set(peer, ticket)
        } else {
          this.claim(peer, ticket)
        }
        return
      }
      const seat = this.table.seats.find((s) => s.socket === peer)
      if (!seat) {
        return
      }
      if (data[0] === LOBBY) {
        this.apply(seat, TableCommandSchema.parse(readLobby(data)))
        return
      }
      const { packet } = readTablePacket(data.slice().buffer)
      if (packet.kind === 'check' || packet.kind === 'catalog') {
        // The host engine may answer after a reconnect, when request IDs can repeat.
        if (this.requests.size >= MAX_REQUESTS) {
          return this.reject(peer, 'protocol')
        }
        const id = (this.requestId = (this.requestId % 0xffffffff) + 1)
        this.requests.set(id, { peer, id: packet.id })
        this.on.packet(seat.number, { ...packet, id })
      } else if (packet.kind === 'frame') {
        this.on.packet(seat.number, packet)
      }
    } catch {
      this.reject(peer, 'protocol')
    }
  }

  send(seat: number, packet: TablePacket) {
    const peer = this.table.seats[seat - 1]?.socket
    if (packet.kind === 'checked' || packet.kind === 'cards') {
      const request = this.requests.get(packet.id)
      this.requests.delete(packet.id)
      if (!request || request.peer !== peer) {
        return
      }
      packet = { ...packet, id: request.id }
    }
    if (peer) {
      this.link.send(peer, tablePacketBytes(seat, packet))
    }
  }
}
