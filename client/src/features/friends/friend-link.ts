import { z } from 'zod'
import {
  FRIEND_CONTROL_PACKET,
  FRIEND_FRAME_HEADER,
  FRIEND_FRAME_PACKET,
  FRIEND_HOST_CLOSE,
  FriendRelayEventSchema,
  hostCloseReason,
  type FriendHostClose,
  type FriendRelayEvent,
} from '@contract/wire-schemas'

const Format = z.enum(['commander', 'constructed'])
const Choice = z.enum(['rematch', 'swap'])
const Name = z.string().min(1).max(180)
const Deck = z.object({ name: Name, list: z.string().min(1).max(100_000) })
const Round = z.number().int().positive().max(0xffffffff)
const Message = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('lobby'), format: Format, loan: Name.nullable(), error: z.boolean() }),
  z.object({ kind: z.literal('ready'), deck: Deck.nullable() }),
  z.object({
    kind: z.literal('check'),
    id: Round,
    text: z.string().max(100_000),
    importing: z.boolean(),
  }),
  z.object({ kind: z.literal('checked'), id: Round, result: z.unknown() }),
  z.object({ kind: z.literal('loading') }),
  z.object({
    kind: z.literal('start'),
    round: Round,
    format: Format,
    matchId: z.string().max(120),
  }),
  z.object({ kind: z.literal('catalog'), round: Round, id: Round, ids: z.array(Round).max(80) }),
  z.object({
    kind: z.literal('cards'),
    round: Round,
    id: Round,
    cards: z.record(z.string(), z.unknown()),
  }),
  z.object({ kind: z.literal('vote'), round: Round, choice: Choice }),
  z.object({ kind: z.literal('change'), round: Round }),
  z.object({ kind: z.literal('reset') }),
  z.object({
    kind: z.literal('finished'),
    round: Round,
    format: Format,
    hostVote: Choice.nullable(),
    hostResult: z.enum(['win', 'loss', 'draw', 'unknown']),
  }),
  z.object({ kind: z.literal('leave') }),
])
export type FriendDeck = z.infer<typeof Deck>
export type Format = z.infer<typeof Format>
export type Choice = z.infer<typeof Choice>
export type Control = z.infer<typeof Message>
export type Packet = Control | { kind: 'frame'; round: number; bytes: Uint8Array }
export type Incoming = Packet | FriendRelayEvent

// Text belongs to the relay. Both peer controls and unmodified GRE envelopes
// travel in binary packets. Bind frames to a round so old sends cannot cross games.
export function packetBytes(packet: Packet): ArrayBuffer {
  if (packet.kind === 'frame') {
    const data = new Uint8Array(FRIEND_FRAME_HEADER + packet.bytes.length)
    data[0] = FRIEND_FRAME_PACKET
    new DataView(data.buffer).setUint32(1, packet.round)
    data.set(packet.bytes, FRIEND_FRAME_HEADER)
    return data.buffer
  }
  return new TextEncoder().encode(
    String.fromCharCode(FRIEND_CONTROL_PACKET) + JSON.stringify(Message.parse(packet)),
  ).buffer
}

export function readPacket(data: string | ArrayBuffer): Incoming {
  if (typeof data === 'string') {
    return FriendRelayEventSchema.parse(JSON.parse(data))
  }
  const bytes = new Uint8Array(data)
  if (bytes[0] === FRIEND_FRAME_PACKET && bytes.length > FRIEND_FRAME_HEADER) {
    return {
      kind: 'frame',
      round: new DataView(data).getUint32(1),
      bytes: bytes.subarray(FRIEND_FRAME_HEADER),
    }
  }
  if (bytes[0] !== FRIEND_CONTROL_PACKET) {
    throw new Error('Unsupported friend message')
  }
  return Message.parse(JSON.parse(new TextDecoder().decode(bytes.subarray(1))))
}

export type LinkFailure = 'protocol' | 'host-left' | 'expired' | 'unavailable' | 'lost'

export class FriendLink {
  private socket: WebSocket | undefined
  private retry: number | undefined
  private queue = Promise.resolve()
  private receive: (message: Incoming) => Promise<void>
  private fail: (reason: LinkFailure) => void

  constructor(receive: (message: Incoming) => Promise<void>, fail: (reason: LinkFailure) => void) {
    this.receive = receive
    this.fail = fail
  }

  connect(code: string, retries = 2) {
    const url = new URL('/api/friends/socket/' + code, location.origin)
    url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
    const socket = new WebSocket(url)
    this.socket = socket
    socket.binaryType = 'arraybuffer'
    let connected = false
    socket.onmessage = ({ data }: MessageEvent<string | ArrayBuffer>) => {
      connected = true
      this.queue = this.queue
        .then(async () => {
          if (socket === this.socket) {
            await this.receive(readPacket(data))
          }
        })
        .catch(() => this.fail('protocol'))
    }
    socket.onclose = ({ code: status }) => {
      if (socket !== this.socket) {
        return
      }
      if (!connected && retries && status === 1006) {
        this.retry = window.setTimeout(() => this.connect(code, retries - 1), 650)
        return
      }
      this.fail(
        status === 4001
          ? 'host-left'
          : status === 4002
            ? 'expired'
            : !connected
              ? 'unavailable'
              : 'lost',
      )
    }
  }

  send = (packet: Packet) => {
    if (this.socket?.readyState === WebSocket.OPEN) {
      this.socket.send(packetBytes(packet))
    }
  }

  /** Closes the socket; a host passes where its table was, for the relay's anonymous log. */
  close(host?: FriendHostClose) {
    window.clearTimeout(this.retry)
    const socket = this.socket
    this.socket = undefined
    if (host) {
      socket?.close(FRIEND_HOST_CLOSE, hostCloseReason(host))
    } else {
      socket?.close(1000)
    }
  }
}
