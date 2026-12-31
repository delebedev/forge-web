import { afterEach, beforeEach, expect, jest, mock, test } from 'bun:test'
import { NearbyChannel } from './nearby-channel'

const globals = ['RTCPeerConnection', 'document'] as const
let previous: (PropertyDescriptor | undefined)[]
let page: EventTarget

class Peer {
  static current: Peer
  readonly channel = {
    label: '',
    ordered: true,
    readyState: 'connecting',
    bufferedAmount: 0,
    send: mock((_frame: Uint8Array<ArrayBuffer>) => {}),
    close: mock(() => {}),
    onmessage: (_event: { data: ArrayBuffer }) => {},
    onopen: () => {},
    onclose: () => {},
  }
  iceGatheringState = 'gathering'
  connectionState = 'new'
  onicegatheringstatechange?: () => void
  onconnectionstatechange?: () => void
  sctp = { maxMessageSize: 4096 }
  localDescription = { type: 'offer', toJSON: () => ({ type: 'offer', sdp: 'complete' }) }
  constructor(options: RTCConfiguration) {
    expect(options.iceServers).toEqual([])
    Peer.current = this
  }
  createDataChannel(label: string, options: RTCDataChannelInit) {
    this.channel.label = label
    this.channel.ordered = options.ordered === true
    return this.channel
  }
  async setLocalDescription() {}
  async setRemoteDescription() {}
  close() {}
}

beforeEach(() => {
  jest.useFakeTimers()
  page = Object.assign(new EventTarget(), { visibilityState: 'visible' })
  previous = globals.map((key) => Object.getOwnPropertyDescriptor(globalThis, key))
  const values = { RTCPeerConnection: Peer, document: page }
  for (const key of globals) {
    Object.defineProperty(globalThis, key, {
      configurable: true,
      writable: true,
      value: values[key],
    })
  }
})
afterEach(() => {
  jest.useRealTimers()
  globals.forEach((key, index) => {
    const descriptor = previous[index]
    if (descriptor) {
      Object.defineProperty(globalThis, key, descriptor)
    } else {
      Reflect.deleteProperty(globalThis, key)
    }
  })
})

async function connect() {
  const on = {
    signal: mock((_description: RTCSessionDescriptionInit) => {}),
    open: mock(() => {}),
    packet: mock((_bytes: Uint8Array) => {}),
    closed: mock(() => {}),
  }
  const link = new NearbyChannel(on)
  const peer = Peer.current
  link.offer()
  await Promise.resolve()
  expect(on.signal).not.toHaveBeenCalled()
  peer.iceGatheringState = 'complete'
  peer.onicegatheringstatechange?.()
  expect(on.signal).toHaveBeenCalledTimes(1)
  expect(on.signal).toHaveBeenCalledWith({ type: 'offer', sdp: 'complete' })
  link.accept({ type: 'answer', sdp: 'answer' })
  peer.channel.readyState = 'open'
  peer.channel.onopen()
  expect(on.open).toHaveBeenCalledTimes(1)
  return { link, on, peer, channel: peer.channel }
}

test('a full table packet crosses the negotiated frame limit and is delivered once, in order', async () => {
  const { link, on, channel, peer } = await connect()
  const bytes = Uint8Array.from({ length: 1024 * 1024 }, (_, i) => i % 251)
  expect(link.send(bytes)).toBe(true)
  for (const [frame] of channel.send.mock.calls) {
    expect(frame.length).toBeLessThanOrEqual(peer.sctp.maxMessageSize)
    channel.onmessage({ data: frame.buffer })
  }
  expect(on.packet).toHaveBeenCalledTimes(1)
  expect(on.packet.mock.calls[0]?.[0]).toEqual(bytes)
  link.close()
  channel.onclose()
  jest.advanceTimersByTime(15000)
  expect(on.closed).not.toHaveBeenCalled()
})

test('a declared size over 1 MiB closes the connection before reassembly', async () => {
  const { on, channel } = await connect()
  const data = new ArrayBuffer(4096)
  new DataView(data).setUint32(0, 1024 * 1024 + 1)
  channel.onmessage({ data })
  expect(on.closed).toHaveBeenCalledTimes(1)
  expect(on.packet).not.toHaveBeenCalled()
})

test('a failed send halfway through a packet abandons this channel', async () => {
  const { link, on, channel } = await connect()
  channel.send
    .mockImplementationOnce(() => {})
    .mockImplementationOnce(() => {
      throw new Error('closed')
    })
  expect(link.send(new Uint8Array(12000))).toBe(false)
  expect(channel.send).toHaveBeenCalledTimes(2)
  expect(on.closed).toHaveBeenCalledTimes(1)
})

test('a repeated fragment never reaches the table', async () => {
  const { link, on, channel } = await connect()
  link.send(new Uint8Array(12000))
  const first = channel.send.mock.calls[0]![0].buffer
  channel.onmessage({ data: first })
  channel.onmessage({ data: first })
  expect(on.closed).toHaveBeenCalledTimes(1)
  expect(on.packet).not.toHaveBeenCalled()
})

test('a board update survives a temporary disconnect and expires only without progress', async () => {
  const { link, on, channel, peer } = await connect()
  const packet = new Uint8Array(12000).fill(42)
  link.send(packet)
  channel.onmessage({ data: channel.send.mock.calls[0]![0].buffer })
  peer.connectionState = 'disconnected'
  peer.onconnectionstatechange?.()
  jest.advanceTimersByTime(12_000)
  peer.connectionState = 'connected'
  peer.onconnectionstatechange?.()
  channel.onmessage({ data: channel.send.mock.calls[1]![0].buffer })
  jest.advanceTimersByTime(12_000)
  channel.onmessage({ data: channel.send.mock.calls[2]![0].buffer })
  expect(on.closed).not.toHaveBeenCalled()
  expect(on.packet).toHaveBeenCalledTimes(1)
  expect(on.packet.mock.calls[0]![0]).toEqual(packet)
})

test('an incomplete packet expires even if the connection stays open', async () => {
  const { link, on, channel } = await connect()
  link.send(new Uint8Array(12000))
  channel.onmessage({ data: channel.send.mock.calls[0]![0].buffer })
  jest.advanceTimersByTime(20_000)
  expect(on.closed).toHaveBeenCalledTimes(1)
  expect(on.packet).not.toHaveBeenCalled()
})

test('a full send queue refuses the entire packet and reports loss once', async () => {
  const { link, on, channel } = await connect()
  channel.bufferedAmount = 4 * 1024 * 1024
  expect(link.send(Uint8Array.of(1))).toBe(false)
  expect(channel.send).not.toHaveBeenCalled()
  expect(link.send(Uint8Array.of(2))).toBe(false)
  expect(on.closed).toHaveBeenCalledTimes(1)
})

test('a page returning to the foreground checks its link without sending game data', async () => {
  const { on, channel } = await connect()
  page.dispatchEvent(new Event('visibilitychange'))
  expect(channel.send).toHaveBeenCalledTimes(1)
  jest.advanceTimersByTime(12_000)
  channel.onmessage({ data: channel.send.mock.calls[0]![0].buffer })
  channel.onmessage({ data: channel.send.mock.calls[1]![0].buffer })
  jest.advanceTimersByTime(15000)
  expect(on.packet).not.toHaveBeenCalled()
  expect(on.closed).not.toHaveBeenCalled()
  page.dispatchEvent(new Event('visibilitychange'))
  jest.advanceTimersByTime(20_000)
  expect(on.closed).toHaveBeenCalledTimes(1)
})

test('a short disconnect can recover, a persistent one releases the link', async () => {
  const { on, peer } = await connect()
  peer.connectionState = 'disconnected'
  peer.onconnectionstatechange?.()
  jest.advanceTimersByTime(10_000)
  expect(on.closed).not.toHaveBeenCalled()
  peer.connectionState = 'connected'
  peer.onconnectionstatechange?.()
  jest.advanceTimersByTime(8000)
  expect(on.closed).not.toHaveBeenCalled()
  peer.connectionState = 'disconnected'
  peer.onconnectionstatechange?.()
  jest.advanceTimersByTime(15_000)
  expect(on.closed).toHaveBeenCalledTimes(1)
})
