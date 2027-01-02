/** A table session on the host page or a guest's forwarded connection. */
import { FORWARD_HOST } from '@contract/forward-wire'
import { HOST_SEAT } from '@contract/table-lobby'
import {
  CreateTableSchema,
  TableCommandSchema,
  TableStateSchema,
  type TableCommand,
} from '@contract/table-wire'
import { z } from 'zod'
import { nearbyHealth, type GuestRoute } from '@engine/runtime/game-health'
import { trackGuestJoined, trackTableCreated } from '@shared/observability/invite-analytics'
import type { NearbyChannel } from './nearby-channel'
import { offerNearbyInvite, type StartInvite } from './nearby-invite'
import { NearbyPair, type StartPair } from './nearby-pair'
import { NearbyLink } from './nearby-link'
import { newForwardIdentity } from './forward-link'
import { OwnedLobby, lobbyBytes, readLobby } from './owned-lobby'
import {
  createHost,
  loadHost,
  storeHost,
  ownedHostCode,
  ownedHostLock,
  forgetHost,
  confirmSeat,
  rememberGame,
  forgetSeat,
  guestTicket,
  type GuestTicket,
} from './owned-save'
import { seatReleased, type CreateTableFn, type NearbyStatus, type TableLinkEnd } from './session'
import { forgetHostGame } from './table-host'
import {
  readTablePacket,
  tablePacketBytes,
  type TableLinkHandlers,
  type TablePacket,
} from './table-packet'

const GuestView = TableStateSchema.extend({ nearby: z.boolean().optional() })

export function cameraPairingSupported() {
  return (
    typeof RTCPeerConnection !== 'undefined' &&
    typeof CompressionStream !== 'undefined' &&
    typeof DecompressionStream !== 'undefined' &&
    typeof globalThis.navigator?.mediaDevices?.getUserMedia === 'function' &&
    !!globalThis.crypto?.subtle
  )
}

export const createOwnedTable: CreateTableFn = async (format, name) => {
  try {
    if (!navigator.locks) {
      return { problem: 'unavailable' }
    }
    const settings = CreateTableSchema.parse({ format, name })
    const result = await createHost(await newForwardIdentity(), settings)
    if (!('problem' in result)) {
      trackTableCreated('table')
    }
    return result
  } catch {
    return { problem: 'unavailable' }
  }
}

/** Discard from the setup page only if no other tab is playing the saved table. */
export async function discardOwnedTable(code: string): Promise<boolean> {
  try {
    return await navigator.locks.request(
      ownedHostLock(code),
      { ifAvailable: true },
      async (lock) => {
        if (!lock || ownedHostCode() !== code) {
          return false
        }
        await forgetHostGame(code)
        forgetHost(code)
        return true
      },
    )
  } catch {
    return false
  }
}

export class OwnedLink {
  private readonly code: string
  private readonly as: number
  private readonly on: TableLinkHandlers
  private generation = 0
  private link?: NearbyLink
  private host?: OwnedLobby
  private guest?: GuestTicket
  /** A guest's latest one, kept after a loss for the message about it. */
  route?: GuestRoute
  /** The seat this guest waits for, and since when. */
  private waiting?: { purpose: 'join' | 'return' | 'reconnect'; previous?: GuestRoute; at: number }
  private leaving = false
  private upgrading?: number
  private release?: () => void
  private clearing?: Promise<void>
  guestEntry: 'friends' | 'nearby' | 'unknown' = 'unknown'

  constructor(
    code: string,
    as: number,
    _game: () => number,
    on: TableLinkHandlers,
    _page?: string,
  ) {
    this.code = code
    this.as = as
    this.on = on
  }

  readonly inviteNearby: StartInvite = (show, connected) => {
    const { host, link } = this
    if (!host?.canInvite() || !link) {
      return
    }
    return offerNearbyInvite(this.code, show, (channel) => {
      if (this.link !== link || !host.canInvite()) {
        return false
      }
      const peer = link.resume(channel)
      if (peer === undefined) {
        return false
      }
      host.joined(peer)
      connected()
      return true
    })
  }

  joinNearby(channel: NearbyChannel, ticket: GuestTicket) {
    if (this.link || ticket.confirmed) {
      return false
    }
    const link = this.guestLink(ticket)
    if (link.resume(channel) === undefined || !link.send(FORWARD_HOST, lobbyBytes(ticket))) {
      // The scan already tells of this failure.
      this.waiting = undefined
      this.close()
      return false
    }
    this.guestEntry = 'nearby'
    return true
  }

  readonly pairNearby: StartPair = (seat, game, show) => {
    const { host, link, guest } = this
    const credential = host ? host.returningKey(seat, game) : guest?.confirmed && guest.credential
    if (!link || !credential) {
      return
    }
    return new NearbyPair({ table: this.code, seat, game, credential }, !!host, show, (channel) => {
      if (this.link !== link || (host && host.returningKey(seat, game) !== credential)) {
        return false
      }
      const peer = link.resume(channel)
      if (peer === undefined) {
        return false
      }
      host?.resume(peer, credential)
      return true
    })
  }

  tryNearby() {
    if (this.host) {
      this.link?.allow(true)
      this.host.allowNearby()
    } else {
      this.link?.tryDirect()
    }
  }

  open() {
    if (this.link) {
      return
    }
    const generation = ++this.generation
    const opening =
      this.as === 1 && ownedHostCode() === this.code
        ? this.openHost(generation)
        : this.openGuest(generation)
    void opening.catch(() => {
      if (generation === this.generation) {
        this.end('lost')
      }
    })
  }

  private async openHost(generation: number) {
    await navigator.locks.request(ownedHostLock(this.code), { ifAvailable: true }, async (lock) => {
      if (generation !== this.generation) {
        return
      }
      if (!lock) {
        return this.end('hosting')
      }
      const saved = loadHost()
      if (saved?.code !== this.code) {
        return this.end('gone')
      }
      const hold = new Promise<void>((resolve) => {
        this.release = resolve
      })
      const link = new NearbyLink(this.code, saved.secret, {
        handover: this.on.handover,
        nearby: this.on.nearby,
        canAnswer: (peer): boolean => host.canConnect(peer),
        ready: () => this.on.forwarding?.(true),
        joined: (peer) => host.joined(peer),
        left: (peer) => host.left(peer),
        packet: (peer, data) => host.receive(peer, data),
        retrying: () => this.on.forwarding?.(false),
        over: (reason) => this.end(reason),
      })
      const host = new OwnedLobby(saved.lobby, link, {
        event: this.on.event,
        packet: this.on.packet,
        save: () => {
          if (storeHost(saved)) {
            return true
          }
          this.end('lost')
          return false
        },
        forgetGame: () => this.clearGame(),
      })
      this.host = host
      this.link = link
      // The lock establishes local ownership even when the forwarding service is down.
      host.ready()
      if (this.link === link) {
        link.open()
      }
      await hold
    })
  }

  private async openGuest(generation: number) {
    this.waiting = { purpose: 'join', at: Date.now() }
    const ticket = await guestTicket(this.code, this.as)
    if (generation !== this.generation) {
      return
    }
    this.guestEntry = ticket.confirmed ? 'unknown' : 'friends'
    this.guestLink(ticket).open()
  }

  private guestLink(ticket: GuestTicket) {
    this.guest = ticket
    this.waiting = {
      purpose: ticket.confirmed ? 'return' : 'join',
      at: this.waiting?.at ?? Date.now(),
    }
    const link = new NearbyLink(this.code, undefined, {
      handover: this.on.handover,
      nearby: (status) => {
        this.upgrade(status?.state)
        this.on.nearby?.(status)
      },
      canAnswer: () => false,
      ready: () => {
        link.send(FORWARD_HOST, lobbyBytes(ticket))
      },
      joined: () => {},
      left: () => {},
      packet: (_, data) => this.receive(ticket, data),
      retrying: (away) => {
        if (!this.leaving) {
          this.waiting ??= { purpose: 'reconnect', previous: this.route, at: Date.now() }
        }
        this.on.retrying(away)
      },
      over: (reason) => this.end(reason),
    })
    this.link = link
    return link
  }

  private upgrade(state?: NearbyStatus['state']) {
    if (state === 'connecting') {
      this.upgrading ??= Date.now()
      return
    }
    if (state === 'direct') {
      this.route = state
    }
    if (this.upgrading !== undefined) {
      const result = state === 'direct' || state === 'fallback' ? state : 'interrupted'
      nearbyHealth({ event: 'nearby.upgrade', result }, this.upgrading)
      this.upgrading = undefined
    }
  }

  /** Left while cut off. The link only returns to tell the host. */
  giveUp() {
    this.leaving = true
    this.waited({ result: 'left' })
  }

  private waited(
    outcome:
      | { result: 'failed'; reason: Exclude<TableLinkEnd, 'left'> }
      | { result: 'left' }
      | { result: 'seated'; route: GuestRoute; in_game: boolean },
  ) {
    if (this.waiting) {
      const { at, ...seat } = this.waiting
      this.waiting = undefined
      if (seat.purpose === 'join' && outcome.result === 'seated') {
        trackGuestJoined()
      }
      nearbyHealth({ event: 'nearby.seat', ...seat, ...outcome }, at)
    }
  }

  private receive(ticket: GuestTicket, data: Uint8Array<ArrayBuffer>) {
    try {
      if (data[0] === 0) {
        const { nearby, ...table } = GuestView.parse(readLobby(data))
        const seat = table.seats[table.you - 1]
        if (
          table.you === HOST_SEAT ||
          seat?.host !== false ||
          seat.kind !== 'person' ||
          !seat.connected
        ) {
          return this.end('protocol')
        }
        this.link?.allow(!!nearby)
        this.route = this.link?.direct ? 'direct' : 'forwarded'
        this.waited({ result: 'seated', route: this.route, in_game: table.stage !== 'lobby' })
        confirmSeat(this.code, this.as, ticket)
        rememberGame(this.code, this.as, table)
        this.on.event({ type: 'table', table })
      } else {
        this.on.packet(HOST_SEAT, readTablePacket(data.slice().buffer).packet)
      }
    } catch {
      this.end('protocol')
    }
  }

  command(command: TableCommand) {
    const valid = TableCommandSchema.safeParse(command)
    if (!valid.success) {
      return
    }
    if (this.host) {
      if (command.type === 'close') {
        this.host.close(true)
        this.clearGame()
        forgetHost(this.code)
        this.end('left')
      } else {
        this.host.command(valid.data)
      }
    } else if (this.guest) {
      const data = lobbyBytes(valid.data)
      if (command.type === 'leave') {
        const ticket = this.guest
        const link = this.link
        this.link = undefined
        link?.leave(data, () => forgetSeat(this.code, this.as, ticket))
      } else {
        this.link?.send(FORWARD_HOST, data)
      }
    }
  }

  send(seat: number, packet: TablePacket): boolean {
    return this.host
      ? this.host.send(seat, packet)
      : (this.link?.send(FORWARD_HOST, tablePacketBytes(HOST_SEAT, packet)) ?? false)
  }

  rejoin() {
    this.link?.rejoin()
  }

  get answerGraceMs() {
    return this.link?.answerGraceMs ?? 0
  }

  private end(reason: TableLinkEnd) {
    this.waited(reason === 'left' ? { result: 'left' } : { result: 'failed', reason })
    if (this.guest && seatReleased(reason)) {
      forgetSeat(this.code, this.as, this.guest)
    }
    this.close()
    this.on.over(reason)
  }

  private clearGame() {
    this.clearing = forgetHostGame(this.code).catch(() => undefined)
  }

  /** An unmount or reload leaves the save and seat available for a fresh page. */
  close() {
    this.waited({ result: 'left' })
    this.upgrade()
    this.generation++
    this.host?.close(false)
    this.host = undefined
    this.guest = undefined
    this.link?.close()
    this.link = undefined
    const release = this.release
    this.release = undefined
    if (release) {
      if (this.clearing) {
        void this.clearing.then(release)
      } else {
        release()
      }
    }
  }
}
