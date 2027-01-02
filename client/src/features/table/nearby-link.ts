/** One route per guest. A socket restart can reuse wire numbers while direct guests keep playing. */
import { FORWARD_HOST } from '@contract/forward-wire'
import type { TableCloseReason } from '@contract/table-wire'
import { ForwardLink, type ForwardHandlers } from './forward-link'
import { NEARBY_SILENCE_MS, type NearbyChannel } from './nearby-channel'
import { NearbyRoute } from './nearby-route'
import { seatReleased, type NearbyStatus, type TableLinkEnd } from './session'

interface Handlers extends ForwardHandlers {
  canAnswer(peer: number): boolean
  nearby?(status?: NearbyStatus): void
}

export class NearbyLink {
  private readonly relay: ForwardLink
  private readonly on: Handlers
  private readonly host: boolean
  private readonly routes = new Map<number, NearbyRoute>()
  private readonly wires = new Map<number, number>()
  private next = 1
  private allowed = false
  private attempted = false
  private leaving?: (reason?: TableLinkEnd) => void

  constructor(code: string, secret: string | undefined, on: Handlers) {
    this.host = secret !== undefined
    this.on = on
    this.relay = new ForwardLink(code, secret, {
      handover: on.handover,
      ready: () => {
        if (!this.host) {
          this.attach(FORWARD_HOST, FORWARD_HOST)
        }
        this.status()
        on.ready()
      },
      joined: (wire) => {
        const peer = this.next++
        this.attach(peer, wire)
        on.joined(peer)
      },
      packet: (wire, data) => {
        const peer = this.wires.get(wire)
        if (peer !== undefined) {
          this.routes.get(peer)?.read(data)
        }
      },
      left: (wire) => {
        const peer = this.wires.get(wire)
        if (peer === undefined) {
          return
        }
        this.wires.delete(wire)
        if (!this.routes.get(peer)?.independent) {
          this.detach(peer)
        }
      },
      retrying: (away) => {
        if (this.leaving) {
          return this.leaving()
        }
        if (this.host && [...this.routes.values()].some((route) => route.independent)) {
          return
        }
        if (!this.host) {
          this.detach(FORWARD_HOST)
        }
        on.retrying(away)
      },
      over: (reason) => {
        if (this.leaving) {
          return this.leaving(reason)
        }
        if (this.host && reason === 'lost') {
          this.relay.open()
        } else {
          on.over(reason)
        }
      },
    })
  }

  open() {
    this.relay.open()
  }

  allow(enabled: boolean) {
    if (this.allowed === enabled) {
      return
    }
    this.allowed = enabled
    this.status()
  }

  get direct() {
    return this.routes.get(FORWARD_HOST)?.direct === true
  }

  get answerGraceMs() {
    const route = this.routes.get(FORWARD_HOST)
    return route?.direct || route?.connecting ? NEARBY_SILENCE_MS : 0
  }

  tryDirect() {
    if (!this.host && this.allowed) {
      this.attempted = true
      this.routes.get(FORWARD_HOST)?.offer()
    }
  }

  private status() {
    if (this.leaving || !this.on.nearby || typeof RTCPeerConnection === 'undefined') {
      return
    }
    const count = [...this.routes.values()].filter((route) => route.direct).length
    // Scanning back into a game does not opt the whole lobby into Nearby.
    if (this.host && !this.allowed) {
      return this.on.nearby({ state: 'available', count })
    }
    if (count > 0) {
      return this.on.nearby({ state: 'direct', count })
    }
    if (!this.allowed) {
      return this.on.nearby(undefined)
    }
    if (this.host) {
      return this.on.nearby({ state: 'waiting', count })
    }
    if (this.routes.get(FORWARD_HOST)?.connecting) {
      return this.on.nearby({ state: 'connecting', count })
    }
    this.on.nearby({ state: this.attempted ? 'fallback' : 'available', count })
  }

  /** A normal reconnect that already reached the relay wins over a scan. */
  resume(channel: NearbyChannel) {
    if (this.leaving || (!this.host && this.routes.has(FORWARD_HOST))) {
      return
    }
    const peer = this.host ? this.next++ : FORWARD_HOST
    if (!this.host) {
      this.relay.close()
    }
    this.attach(peer).resume(channel)
    this.status()
    return peer
  }

  private attach(peer: number, wire?: number) {
    const route = new NearbyRoute(this.host, {
      relay: (data) =>
        wire !== undefined && this.wires.get(wire) === peer && this.relay.send(wire, data),
      receive: (data) => {
        if (!this.leaving) {
          this.on.packet(peer, data)
        }
      },
      canAnswer: () => this.allowed && this.on.canAnswer(peer),
      changed: () => {
        if (wire !== undefined && route.direct && !this.host) {
          // Only the host keeps listening for invitations.
          this.wires.delete(wire)
          this.relay.close()
        }
        this.status()
      },
      lost: (reason) => {
        if (this.leaving) {
          return this.leaving(reason)
        }
        if (this.routes.get(peer) !== route) {
          return
        }
        if (this.host) {
          this.detach(peer, 'restart')
        } else if (reason) {
          this.on.over(reason)
        } else {
          this.rejoin()
        }
      },
    })
    this.routes.set(peer, route)
    if (wire !== undefined) {
      this.wires.set(wire, peer)
    }
    return route
  }

  private detach(peer: number, reason?: TableCloseReason) {
    const route = this.routes.get(peer)
    if (!route) {
      return
    }
    this.routes.delete(peer)
    for (const [wire, current] of this.wires) {
      if (current === peer) {
        this.wires.delete(wire)
        if (this.host && reason) {
          this.relay.drop(wire, reason)
        }
      }
    }
    route.close(reason)
    if (this.host) {
      this.on.left(peer)
    } else {
      this.allowed = false
    }
    this.status()
  }

  send(peer: number, data: Uint8Array<ArrayBuffer>) {
    return this.routes.get(peer)?.send(data) ?? false
  }

  rejoin() {
    if (!this.host && !this.leaving) {
      this.detach(FORWARD_HOST)
      this.relay.close()
      this.on.retrying(false)
      this.relay.open()
    }
  }

  /** The page has detached. Finish any switch and wait for the host to release this seat.
   * A timeout or a broken connection leaves the ticket intact for a later return. */
  leave(data: Uint8Array<ArrayBuffer>, forget: () => void) {
    const timeout = setTimeout(() => this.leaving?.(), 5_000)
    this.leaving = (reason) => {
      clearTimeout(timeout)
      this.close()
      if (seatReleased(reason)) {
        forget()
      }
    }
    if (!this.send(FORWARD_HOST, data)) {
      this.leaving()
    }
  }

  drop(peer: number, reason: TableCloseReason) {
    this.detach(peer, reason)
  }

  close() {
    this.relay.close()
    for (const route of this.routes.values()) {
      route.close()
    }
    this.routes.clear()
    this.wires.clear()
  }
}
