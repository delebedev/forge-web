import { afterEach, beforeEach, expect, jest, mock, test } from 'bun:test'
import { forwardPacket, readForwardPacket } from '@contract/forward-wire'
import { TABLE_CLOSE } from '@contract/table-wire'
import { triesEvery } from './relay-return'
import { NearbyLink } from './nearby-link'

class Socket {
  static readonly OPEN = 1
  static last: Socket
  readyState = 1
  sent: Uint8Array[] = []
  constructor() {
    Socket.last = this
  }
  send(bytes: Uint8Array) {
    this.sent.push(bytes)
  }
  close() {}
  onclose = (_event: { code: number }) => {}
  onmessage = (_event: { data: string | ArrayBuffer }) => {}
  event(value: unknown) {
    this.onmessage({ data: JSON.stringify(value) })
  }
  packet(peer: number, data: Uint8Array) {
    this.onmessage({ data: forwardPacket(peer, data).buffer })
  }
  take() {
    return readForwardPacket(this.sent.shift()!)
  }
}

class Peer {
  static peers: Peer[] = []
  channel = {
    label: 'forge-table',
    ordered: true,
    readyState: 'open',
    bufferedAmount: 0,
    close: () => {},
    send: mock((_data: Uint8Array<ArrayBuffer>) => {}),
    onopen: () => {},
    onclose: () => {},
    onmessage: (_event: { data: ArrayBuffer }) => {},
  }
  iceGatheringState = 'complete'
  ondatachannel = (_event: { channel: Peer['channel'] }) => {}
  type = 'answer'
  get localDescription() {
    return { type: this.type, toJSON: () => ({ type: this.type, sdp: 'description' }) }
  }
  constructor() {
    Peer.peers.push(this)
  }
  createDataChannel() {
    this.type = 'offer'
    this.channel.readyState = 'connecting'
    return this.channel
  }
  async setLocalDescription() {}
  async setRemoteDescription() {}
  close = mock(() => {})
  deliver(to: Peer) {
    const [frame] = this.channel.send.mock.calls.shift()!
    to.channel.onmessage({ data: frame.buffer })
  }
}

const platform = ['RTCPeerConnection', 'WebSocket', 'document', 'location'] as const
let previous: (PropertyDescriptor | undefined)[]
const links: NearbyLink[] = []

beforeEach(() => {
  jest.useFakeTimers()
  Peer.peers = []
  const values = {
    RTCPeerConnection: Peer,
    WebSocket: Socket,
    document: new EventTarget(),
    location: new URL('https://forge.test'),
  }
  previous = platform.map((key) => Object.getOwnPropertyDescriptor(globalThis, key))
  for (const key of platform) {
    Object.defineProperty(globalThis, key, { configurable: true, value: values[key] })
  }
})

afterEach(() => {
  for (const link of links.splice(0)) {
    link.close()
  }
  jest.useRealTimers()
  platform.forEach((key, i) => {
    const descriptor = previous[i]
    if (descriptor) {
      Object.defineProperty(globalThis, key, descriptor)
    } else {
      Reflect.deleteProperty(globalThis, key)
    }
  })
})

function open(host: boolean) {
  const on = {
    ready: mock(() => {}),
    joined: mock((_peer: number) => {}),
    left: mock((_peer: number) => {}),
    packet: mock((_peer: number, _bytes: Uint8Array) => {}),
    over: mock(() => {}),
    retrying: mock(() => {}),
    canAnswer: mock(() => true),
    nearby: mock(() => {}),
  }
  const link = new NearbyLink('a'.repeat(40), host ? 'b'.repeat(64) : undefined, on)
  links.push(link)
  link.open()
  const socket = Socket.last
  socket.event({ type: 'ready' })
  if (host) {
    socket.event({ type: 'joined', peer: 1 })
  }
  return { link, on, socket }
}

async function attempt() {
  const host = open(true)
  const guest = open(false)
  guest.link.tryDirect()
  expect(Peer.peers).toHaveLength(0)
  guest.link.allow(true)
  guest.link.tryDirect()
  await Promise.resolve()
  const offer = guest.socket.take()
  expect(offer.peer).toBe(0)
  return { host, guest, offer }
}

test('neither an unsolicited offer nor an unseated guest can start a host connection', async () => {
  const { host, guest, offer } = await attempt()
  host.socket.packet(1, offer.data)
  expect(Peer.peers).toHaveLength(1)
  guest.socket.packet(0, host.socket.take().data)
  expect(guest.on.nearby).toHaveBeenLastCalledWith({ state: 'fallback', count: 0 })
  host.link.allow(true)
  host.on.canAnswer.mockReturnValue(false)
  host.socket.packet(1, offer.data)
  expect(Peer.peers).toHaveLength(1)
  expect(guest.link.send(0, Uint8Array.of(1, 42))).toBe(true)
  expect(guest.socket.take().data).toEqual(Uint8Array.of(1, 42))
})

async function connecting() {
  const { host, guest, offer } = await attempt()
  host.link.allow(true)
  host.socket.packet(1, offer.data)
  await Promise.resolve()
  await Promise.resolve()
  guest.socket.packet(0, host.socket.take().data)
  const a = Peer.peers[0]!
  const b = Peer.peers[1]!
  a.channel.readyState = 'open'
  a.channel.onopen()
  b.ondatachannel({ channel: b.channel })
  return { host, guest, a, b }
}

test('an interrupted switch reconnects without resending a queued action', async () => {
  const { guest, a } = await connecting()
  guest.socket.take()
  guest.link.send(0, Uint8Array.of(1, 77))
  a.channel.onclose()
  expect(guest.socket.sent).toHaveLength(0)
  expect(guest.on.retrying).toHaveBeenCalledTimes(1)
  expect(Socket.last).not.toBe(guest.socket)
  Socket.last.event({ type: 'ready' })
  expect(Socket.last.sent).toHaveLength(0)
})

test('an early acknowledgement cannot reorder packets and a new socket cannot inherit a direct seat', async () => {
  const { host, guest, a, b } = await connecting()
  const next = Uint8Array.of(2, 20)
  host.link.send(1, next)
  host.socket.packet(1, guest.socket.take().data)
  b.deliver(a)
  guest.socket.packet(0, Uint8Array.of(2, 10))
  guest.socket.packet(0, host.socket.take().data)
  expect(guest.on.nearby).toHaveBeenLastCalledWith({ state: 'direct', count: 1 })
  host.socket.event({ type: 'left', peer: 1 })
  a.deliver(b)
  b.deliver(a)
  expect(guest.on.packet.mock.calls).toEqual([
    [0, Uint8Array.of(2, 10)],
    [0, next],
  ])
  expect(host.socket.sent).toHaveLength(0)
  host.socket.onclose({ code: 1012 })
  expect(host.on.left).not.toHaveBeenCalled()
  expect(host.on.retrying).not.toHaveBeenCalled()
  jest.advanceTimersByTime(300)
  const socket = Socket.last
  socket.event({ type: 'ready' })
  socket.event({ type: 'joined', peer: 1 })
  expect(host.on.joined.mock.calls).toEqual([[1], [2]])
  const last = Uint8Array.of(2, 30)
  host.link.send(1, last)
  b.deliver(a)
  expect(guest.on.packet).toHaveBeenLastCalledWith(0, last)
  expect(socket.sent).toHaveLength(0)
  host.link.send(2, Uint8Array.of(3, 40))
  expect(socket.take()).toEqual({ peer: 1, data: Uint8Array.of(3, 40) })
  host.link.drop(1, 'removed')
  expect(b.close).not.toHaveBeenCalled()
  b.deliver(a)
  expect(guest.on.over).toHaveBeenCalledWith('removed')
  expect(host.on.left.mock.calls).toEqual([[1]])
})

function switchBoth({ host, guest, a, b }: Awaited<ReturnType<typeof connecting>>) {
  host.socket.packet(1, guest.socket.take().data)
  guest.socket.packet(0, host.socket.take().data)
  a.deliver(b)
  b.deliver(a)
  host.socket.event({ type: 'left', peer: 1 })
}

test('the host keeps playing after exhausting the socket retry budget', async () => {
  const pair = await connecting()
  switchBoth(pair)
  const { host, guest, b } = pair
  let socket = host.socket
  for (let i = 0; i <= triesEvery(3_000); i++) {
    socket.onclose({ code: 1006 })
    jest.advanceTimersByTime(3_000)
    expect(Socket.last).not.toBe(socket)
    socket = Socket.last
  }
  expect(host.on.over).not.toHaveBeenCalled()
  expect(host.on.left).not.toHaveBeenCalled()
  const next = Uint8Array.of(2, 21)
  expect(host.link.send(1, next)).toBe(true)
  b.deliver(pair.a)
  expect(guest.on.packet).toHaveBeenCalledWith(0, next)
})

for (const stage of ['switching', 'direct']) {
  test(`leaving while ${stage} waits for the host to confirm before forgetting the seat`, async () => {
    const pair = await connecting()
    const { host, guest, a, b } = pair
    const forget = mock(() => {})
    const leave = Uint8Array.of(0, 42)
    if (stage === 'switching') {
      guest.link.leave(leave, forget)
      switchBoth(pair)
    } else {
      switchBoth(pair)
      guest.link.leave(leave, forget)
    }
    expect(a.close).not.toHaveBeenCalled()
    a.deliver(b)
    expect(host.on.packet).toHaveBeenCalledWith(1, leave)
    host.link.drop(1, 'left')
    expect(b.close).not.toHaveBeenCalled()
    expect(forget).not.toHaveBeenCalled()
    b.deliver(a)
    expect(forget).toHaveBeenCalledTimes(1)
    expect(a.close).toHaveBeenCalledTimes(1)
    b.channel.onclose()
    expect(b.close).toHaveBeenCalledTimes(1)
    expect(guest.on.retrying).not.toHaveBeenCalled()
  })
}

test('a lost final answer leaves the ticket usable and bounds both connections', async () => {
  const pair = await connecting()
  switchBoth(pair)
  const { host, guest, a, b } = pair
  const forget = mock(() => {})
  guest.link.leave(Uint8Array.of(0, 42), forget)
  host.link.drop(1, 'hostLeft')
  jest.advanceTimersByTime(5_000)
  expect(forget).not.toHaveBeenCalled()
  expect(a.close).toHaveBeenCalledTimes(1)
  expect(b.close).toHaveBeenCalledTimes(1)
})

test('a forwarded leave uses the same host confirmation', () => {
  const guest = open(false)
  const forget = mock(() => {})
  guest.link.leave(Uint8Array.of(0, 42), forget)
  expect(forget).not.toHaveBeenCalled()
  guest.socket.onclose({ code: TABLE_CLOSE.left })
  expect(forget).toHaveBeenCalledTimes(1)
})
