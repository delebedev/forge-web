/** One ordered, reliable connection between a guest and the host. Signaling carries a single
 * complete offer and answer. A replacement connection always starts at a packet boundary. */
import { ReturnCheck } from './relay-return'

const LABEL = 'forge-table'
const MAX_PACKET = 1024 * 1024
const MAX_BUFFER = 4 * MAX_PACKET
const MAX_FRAME = 16 * 1024
const MIN_FRAME = 1024
const HEADER = 8
// A backgrounded iPad can report a nine-second disconnect and recover on the same channel.
const DISCONNECTED_MS = 15_000
// Allow a temporary disconnect plus time for retransmission or a foreground ping.
export const NEARBY_SILENCE_MS = DISCONNECTED_MS + 5_000
const PING = 1
const PONG = 2

interface Handlers {
  signal(description: RTCSessionDescriptionInit): void
  open(): void
  packet(data: Uint8Array<ArrayBuffer>): void
  closed(): void
}

export class NearbyChannel {
  private on: Handlers
  private readonly peer = new RTCPeerConnection({ iceServers: [] })
  private channel?: RTCDataChannel
  private state: 'new' | 'negotiating' | 'awaiting-answer' | 'open' | 'closed' = 'new'
  private disconnected?: ReturnType<typeof setTimeout>
  private partial?: Uint8Array<ArrayBuffer>
  private received = 0
  private expiry?: ReturnType<typeof setTimeout>
  private readonly returned = new ReturnCheck(
    () => this.control(PING),
    () => this.fail(),
    NEARBY_SILENCE_MS,
  )

  constructor(on: Handlers) {
    this.on = on
    this.peer.ondatachannel = ({ channel }) => this.bind(channel)
    this.peer.onconnectionstatechange = () => {
      clearTimeout(this.disconnected)
      const state = this.peer.connectionState
      if (state === 'failed' || state === 'closed') {
        this.fail()
      } else if (state === 'disconnected') {
        this.disconnected = setTimeout(this.fail, DISCONNECTED_MS)
      }
    }
  }

  handoff(on: Pick<Handlers, 'packet' | 'closed'>) {
    this.on = { ...on, signal: () => {}, open: () => {} }
  }

  offer(): void {
    if (this.state !== 'new') {
      return this.fail()
    }
    void this.negotiate().catch(this.fail)
  }

  accept(description: RTCSessionDescriptionInit): void {
    if (!(
      (description.type === 'offer' && this.state === 'new') ||
      (description.type === 'answer' && this.state === 'awaiting-answer')
    )) {
      return this.fail()
    }
    void this.negotiate(description).catch(this.fail)
  }

  private async negotiate(remote?: RTCSessionDescriptionInit) {
    this.state = 'negotiating'
    if (remote) {
      await this.peer.setRemoteDescription(remote)
      if (remote.type === 'answer' || this.peer.signalingState === 'closed') {
        return
      }
    } else {
      this.bind(this.peer.createDataChannel(LABEL, { ordered: true }))
    }
    // The browser creates an answer if it has a remote offer, otherwise an offer.
    await this.peer.setLocalDescription()
    if (this.peer.signalingState === 'closed') {
      return
    }
    this.peer.onicegatheringstatechange = this.announce
    this.announce()
  }

  private readonly announce = () => {
    if (this.state !== 'negotiating' || this.peer.iceGatheringState !== 'complete') {
      return
    }
    this.peer.onicegatheringstatechange = null
    const description = this.peer.localDescription
    if (!description) {
      return this.fail()
    }
    if (description.type === 'offer') {
      this.state = 'awaiting-answer'
    }
    this.on.signal(description.toJSON())
  }

  private bind(channel: RTCDataChannel) {
    if (
      this.channel ||
      this.state === 'closed' ||
      channel.label !== LABEL ||
      !channel.ordered ||
      channel.maxPacketLifeTime != null ||
      channel.maxRetransmits != null
    ) {
      channel.close()
      return this.fail()
    }
    this.channel = channel
    channel.binaryType = 'arraybuffer'
    channel.onclose = this.fail
    channel.onerror = this.fail
    channel.onmessage = ({ data }: MessageEvent<unknown>) => this.receive(data)
    const open = () => {
      if (this.state === 'negotiating') {
        this.state = 'open'
        this.returned.start()
        this.on.open()
      }
    }
    channel.onopen = open
    if (channel.readyState === 'open') {
      open()
    }
  }

  /** Frame each packet with its total length and the payload offset. Check the entire
   * packet against the send budget before handing the first fragment to the browser. */
  send(data: Uint8Array<ArrayBuffer>): boolean {
    const channel = this.channel
    const frameSize = Math.min(this.peer.sctp?.maxMessageSize || MAX_FRAME, MAX_FRAME)
    const payload = frameSize - HEADER
    const count = Math.max(1, Math.ceil(data.length / payload))
    if (
      this.state !== 'open' ||
      channel?.readyState !== 'open' ||
      frameSize < MIN_FRAME ||
      data.length > MAX_PACKET ||
      channel.bufferedAmount + data.length + HEADER * count > MAX_BUFFER
    ) {
      this.fail()
      return false
    }
    try {
      for (let part = 0; part < count; part++) {
        const offset = part * payload
        const bytes = data.subarray(offset, offset + payload)
        const frame = new Uint8Array(HEADER + bytes.length)
        const view = new DataView(frame.buffer)
        view.setUint32(0, data.length)
        view.setUint32(4, offset)
        frame.set(bytes, HEADER)
        channel.send(frame)
      }
      return true
    } catch {
      this.fail()
      return false
    }
  }

  private control(value: number): boolean {
    const channel = this.channel
    if (channel?.readyState === 'open' && channel.bufferedAmount < MAX_BUFFER) {
      try {
        channel.send(Uint8Array.of(value))
        return true
      } catch {
        // A foreground check can race a network change.
      }
    }
    this.fail()
    return false
  }

  private receive(data: unknown) {
    if (this.state !== 'open' || !(data instanceof ArrayBuffer) || data.byteLength > MAX_FRAME) {
      return this.fail()
    }
    this.returned.heard()
    const frame = new DataView(data)
    if (data.byteLength === 1) {
      if (frame.getUint8(0) === PING) {
        this.control(PONG)
      } else if (frame.getUint8(0) !== PONG) {
        this.fail()
      }
      return
    }
    if (data.byteLength < HEADER) {
      return this.fail()
    }
    const size = frame.getUint32(0)
    const offset = frame.getUint32(4)
    const end = offset + data.byteLength - HEADER
    if (
      offset !== this.received ||
      size > MAX_PACKET ||
      end > size ||
      (this.partial && size !== this.partial.length) ||
      (end < size && data.byteLength < MIN_FRAME)
    ) {
      return this.fail()
    }
    const packet = this.partial ?? new Uint8Array(size)
    packet.set(new Uint8Array(data, HEADER), offset)
    if (end < size) {
      this.partial = packet
      this.received = end
      clearTimeout(this.expiry)
      this.expiry = setTimeout(this.fail, NEARBY_SILENCE_MS)
      return
    }
    clearTimeout(this.expiry)
    this.expiry = undefined
    this.partial = undefined
    this.received = 0
    this.on.packet(packet)
  }

  private readonly fail = () => {
    if (this.state !== 'closed') {
      this.close()
      this.on.closed()
    }
  }

  close(): void {
    if (this.state === 'closed') {
      return
    }
    this.state = 'closed'
    this.returned.stop()
    clearTimeout(this.disconnected)
    clearTimeout(this.expiry)
    this.partial = undefined
    this.peer.onicegatheringstatechange = null
    this.peer.onconnectionstatechange = null
    this.peer.ondatachannel = null
    this.channel?.close()
    this.peer.close()
  }
}
