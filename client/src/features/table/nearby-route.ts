/** Ordered transfer of one seat between a forwarded socket and a direct connection. */
import { reportNearby } from '@engine/runtime/nearby-health'
import { z } from 'zod'
import { TABLE_CLOSE, type TableCloseReason } from '@contract/table-wire'
import { NearbyChannel } from './nearby-channel'

// Lobby messages start with zero. Game packets start with a seat number.
const CONTROL = 255
const TIMEOUT = 15_000
type Packet = Uint8Array<ArrayBuffer>
const description = z.string().min(1).max(60_000)
const signal = z.discriminatedUnion('type', [
  z.object({ type: z.literal('offer'), sdp: description }),
  z.object({ type: z.literal('answer'), sdp: description }),
  z.object({ type: z.literal('switch') }),
  z.object({ type: z.literal('cancel') }),
  z.object({ type: z.literal('ack') }),
  z.object({
    type: z.literal('end'),
    reason: z.enum(Object.keys(TABLE_CLOSE) as TableCloseReason[]),
  }),
])
function control(message: z.infer<typeof signal>) {
  const body = new TextEncoder().encode(JSON.stringify(message))
  const packet = new Uint8Array(1 + body.length)
  packet[0] = CONTROL
  packet.set(body, 1)
  return packet
}

interface RouteEvents {
  relay(data: Packet): boolean
  receive(data: Packet): void
  canAnswer(): boolean
  changed(): void
  lost(reason?: TableCloseReason): void
}

export class NearbyRoute {
  private upgrade?: number
  private channel?: NearbyChannel
  private timer?: ReturnType<typeof setTimeout>
  private sent = false
  private received = false
  private acknowledged = false
  private queue: Packet[] = []
  private queued = 0
  private readonly on: RouteEvents
  private readonly host: boolean

  constructor(host: boolean, on: RouteEvents) {
    this.host = host
    this.on = on
  }

  get direct() {
    return this.independent && this.acknowledged
  }

  get connecting() {
    return !!this.channel && !this.direct
  }

  /** Both directions have sent their last socket packet. Only the channel is needed now. */
  get independent() {
    return this.sent && this.received
  }

  /** A fresh connection has no forwarded packets to drain in either direction. */
  resume(channel: NearbyChannel) {
    this.channel = channel
    this.sent = this.received = this.acknowledged = true
    channel.handoff({
      packet: (data) => this.read(data, true),
      closed: () => {
        if (this.channel === channel) {
          this.failed()
        }
      },
    })
  }

  offer() {
    if (!this.host && !this.channel) {
      this.upgrade = Date.now()
      this.begin()
    }
  }

  private outcome(result: 'direct' | 'fallback' | 'interrupted') {
    if (this.upgrade !== undefined) {
      reportNearby({ event: 'nearby.upgrade', result }, this.upgrade)
      this.upgrade = undefined
    }
  }

  private begin(offer?: RTCSessionDescriptionInit) {
    try {
      const channel = new NearbyChannel({
        signal: ({ type, sdp }) => {
          if (this.channel === channel && (type === 'offer' || type === 'answer') && sdp) {
            this.on.relay(control({ type, sdp }))
          }
        },
        open: () => {
          if (this.channel !== channel) {
            return
          }
          this.sent = true
          if (!this.on.relay(control({ type: 'switch' }))) {
            return this.failed()
          }
          if (this.received) {
            this.ack()
          }
        },
        packet: (data) => {
          if (this.channel === channel) {
            this.read(data, true)
          }
        },
        closed: () => {
          if (this.channel === channel) {
            this.failed()
          }
        },
      })
      this.channel = channel
      this.timer = setTimeout(() => this.failed(), TIMEOUT)
      this.on.changed()
      if (offer) {
        channel.accept(offer)
      } else {
        channel.offer()
      }
    } catch {
      this.failed()
    }
  }

  // The direct acknowledgement proves the other end drained this direction of the socket.
  private ack() {
    if (this.channel?.send(control({ type: 'ack' }))) {
      this.activate()
    }
  }

  private activate() {
    if (!this.direct) {
      return
    }
    this.outcome('direct')
    clearTimeout(this.timer)
    for (const packet of this.queue) {
      if (!this.channel?.send(packet)) {
        return
      }
    }
    this.queue = []
    this.queued = 0
    this.on.changed()
  }

  read(data: Packet, direct = false) {
    if (data[0] !== CONTROL) {
      if (direct === this.received && (!direct || this.direct)) {
        this.on.receive(data)
      }
      return
    }
    if (data.length > 65536) {
      return this.failed()
    }
    let message
    try {
      message = signal.parse(JSON.parse(new TextDecoder().decode(data.subarray(1))))
    } catch {
      return this.failed()
    }
    if (direct) {
      if (message.type === 'end' && !this.host) {
        this.on.lost(message.reason)
      } else if (message.type === 'ack' && this.sent && !this.acknowledged) {
        this.acknowledged = true
        this.activate()
      }
      return
    }
    if (this.direct) {
      return
    }
    switch (message.type) {
      case 'offer':
        if (this.host && !this.channel) {
          if (this.on.canAnswer()) {
            this.begin(message)
          } else {
            this.on.relay(control({ type: 'cancel' }))
          }
        }
        break
      case 'answer':
        if (!this.host) {
          this.channel?.accept(message)
        }
        break
      case 'switch':
        if (!this.channel || this.received) {
          return this.on.lost()
        }
        this.received = true
        if (this.sent) {
          this.ack()
        }
        break
      case 'cancel':
        if (this.channel) {
          this.failed(false)
        }
        break
    }
  }

  send(data: Packet) {
    if (this.direct) {
      return this.channel!.send(data)
    }
    if (!this.sent) {
      return this.on.relay(data)
    }
    this.queued += data.byteLength
    if (this.queued > 2 * 1024 * 1024) {
      this.failed()
      return false
    }
    this.queue.push(data)
    return true
  }

  private failed(notify = true) {
    // After a switch marker, reconnect from the ticket. Never repeat a queued action.
    const restart = this.received || this.sent
    this.outcome(restart ? 'interrupted' : 'fallback')
    this.close()
    if (restart) {
      return this.on.lost()
    }
    if (notify) {
      this.on.relay(control({ type: 'cancel' }))
    }
    this.on.changed()
  }

  close(reason?: TableCloseReason) {
    this.outcome('interrupted')
    clearTimeout(this.timer)
    const channel = this.channel
    this.channel = undefined
    // The guest closes its peer on receiving the reason. Give the ordered channel
    // time to deliver it, even if the guest hasn't acknowledged the switch yet.
    if (reason && this.sent && channel?.send(control({ type: 'end', reason }))) {
      setTimeout(() => channel.close(), 5_000)
    } else {
      channel?.close()
    }
    this.queue = []
    this.queued = 0
    this.sent = this.received = this.acknowledged = false
  }
}
