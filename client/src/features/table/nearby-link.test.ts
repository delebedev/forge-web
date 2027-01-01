import { afterEach, beforeEach, expect, jest, mock, spyOn, test } from 'bun:test'
import { GameHealthInputSchema } from '@contract/game-health'
import {
  ActionType,
  ClientMessageType,
  ClientToMatchServiceMessageType,
} from '@engine/generated/gre'
import { gameHealth } from '@engine/runtime/game-health'
import { GameAnalytics } from '@engine/runtime/gre-game-analytics'
import { greStore } from '@engine/runtime/gre-store'
import { availableActions, fullGameState } from '@engine/testing/gre-test-frames'
import { decodeMessage } from '@engine/wire/gre-proto'
import { forwardPacket, readForwardPacket } from '@contract/forward-wire'
import { TABLE_CLOSE, type TableEvent, type TableState } from '@contract/table-wire'
import { GuestAnswers } from './guest-answers'
import { TableRoom } from './table-room'
import { triesEvery } from './relay-return'
import { NearbyPair, type PairAttempt, type PairProgress } from './nearby-pair'
import { makeCode, readCode, CodeReader } from './nearby-code'
import { OwnedLink, createOwnedTable } from './owned-link'
import { confirmSeat, createHost, guestTicket, loadHost } from './owned-save'
import { lobbyBytes } from './owned-lobby'
import { NearbyLink } from './nearby-link'
import { scanNearbyInvite } from './nearby-invite'
import { readTablePacket, tablePacketBytes } from './table-packet'

class Socket {
  static readonly OPEN = 1
  static readonly CLOSING = 2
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

const platform = [
  'RTCPeerConnection',
  'WebSocket',
  'document',
  'location',
  'localStorage',
  'navigator',
  'window',
] as const
let previous: (PropertyDescriptor | undefined)[]
const links: NearbyLink[] = []
const inviteLinks: OwnedLink[] = []
const invites: PairAttempt[] = []

function memoryStorage() {
  const items = new Map<string, string>()
  return {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => items.set(key, value),
    removeItem: (key: string) => items.delete(key),
  }
}

/** The outcomes told so far, each a message that the server takes. */
const told = (): object[] =>
  sent.mock.calls.map(([message]) =>
    GameHealthInputSchema.parse({ ...message, page_release: 'abcdef1' }),
  )
let sent: ReturnType<typeof spyOn<typeof gameHealth, 'send'>>
const tracked = mock<NonNullable<Window['umami']>['track']>(() => {})

beforeEach(() => {
  sent = spyOn(gameHealth, 'send').mockImplementation(() => {})
  tracked.mockClear()
  jest.useFakeTimers()
  Peer.peers = []
  const values = {
    localStorage: memoryStorage(),
    navigator: {
      locks: {
        request: (_name: string, ...args: unknown[]) =>
          (args.at(-1) as (lock: object) => unknown)({}),
      },
    },
    RTCPeerConnection: Peer,
    WebSocket: Socket,
    document: new EventTarget(),
    location: new URL('https://forge.test'),
    window: { umami: { track: tracked } },
  }
  previous = platform.map((key) => Object.getOwnPropertyDescriptor(globalThis, key))
  for (const key of platform) {
    Object.defineProperty(globalThis, key, { configurable: true, value: values[key] })
  }
})

test('only a newly created table counts, even when tracking fails', async () => {
  tracked.mockImplementationOnce(() => {
    throw new Error('Tracker unavailable')
  })
  const result = await createOwnedTable('constructed', 'Ann')
  if ('problem' in result) {
    throw new Error(`Could not create a table: ${result.problem}`)
  }
  expect(loadHost()?.code).toBe(result.code)
  expect(await createOwnedTable('constructed', 'Ann')).toEqual({ ...result, problem: 'busy' })
  expect(tracked.mock.calls).toEqual([['table-created', { kind: 'table' }]])
})

afterEach(() => {
  for (const invite of invites.splice(0)) {
    invite.close()
  }
  for (const link of inviteLinks.splice(0)) {
    link.close()
  }
  for (const link of links.splice(0)) {
    link.close()
  }
  sent.mockRestore()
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

test('a direct guest gives a sleeping peer time to deliver its receipt', async () => {
  const connection = await connecting()
  switchBoth(connection)
  const { guest } = connection
  expect(guest.link.direct).toBe(true)
  const rejoin = mock(() => guest.link.rejoin())
  const answers = new GuestAnswers(
    rejoin,
    () => {},
    () => guest.link.answerGraceMs,
  )

  answers.send(true, 1, () => guest.link.send(0, Uint8Array.of(1, 42)))
  jest.advanceTimersByTime(9_000)
  expect(guest.link.direct).toBe(true)
  answers.received(1)
  jest.advanceTimersByTime(25_000)
  expect(rejoin).not.toHaveBeenCalled()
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

const scope = { table: 'a'.repeat(40), game: 3, seat: 2, credential: 'b'.repeat(32) }

test('a scan accepts out-of-order frames and duplicates, never mixing seats, games or attempts', async () => {
  const text = 'offer ' + Array.from({ length: 32 }, () => crypto.randomUUID()).join(' ')
  const { frames, id } = await makeCode(scope, text)
  expect(frames.length).toBeGreaterThan(1)
  const other = await makeCode(scope, 'another')
  const reader = new CodeReader()
  expect(reader.read('FN1.' + id + '.33.0.A').code).toBeUndefined()
  expect(reader.read('FN1.' + id + '.1.1.A').code).toBeUndefined()
  expect(reader.read(frames.at(-1)!).code).toBeUndefined()
  const replacement = reader.read(other.frames[0]!).code!
  expect(await readCode(scope, replacement)).toBe('another')
  expect(reader.read(frames.at(-1)!).code).toBeUndefined()
  const code = frames
    .reverse()
    .map((f) => reader.read(f))
    .at(-1)!.code!
  expect(await readCode(scope, code)).toBe(text)
  for (const change of [
    { game: 4 },
    { seat: 3 },
    { table: 'c'.repeat(40) },
    { credential: 'd'.repeat(32) },
  ]) {
    expect(await readCode({ ...scope, ...change }, code).catch(() => undefined)).toBeUndefined()
  }
  const reply = await makeCode(scope, 'answer', id)
  const answer = new CodeReader().read(reply.frames[0]!).code!
  expect(await readCode(scope, answer).catch(() => undefined)).toBeUndefined()
  expect(await readCode(scope, answer, other.id).catch(() => undefined)).toBeUndefined()
  expect(await readCode(scope, answer, id)).toBe('answer')
  expect(await makeCode(scope, 'x'.repeat(60001)).catch(() => undefined)).toBeUndefined()
})

function progress() {
  const frames = Promise.withResolvers<string[]>()
  const show = mock((step: PairProgress) => {
    if (Array.isArray(step)) {
      frames.resolve(step)
    }
    if (step === 'failed') {
      frames.reject(new Error('Pair failed'))
    }
  })
  return { frames: frames.promise, show }
}

test('two scans resume a dropped guest, leave the other socket alone and retry after direct loss', async () => {
  const host = open(true)
  const guest = open(false)
  guest.socket.onclose({ code: 1006 })
  const offer = progress()
  const reply = progress()
  let peer: number | undefined
  const first = new NearbyPair(scope, true, offer.show, (channel) => {
    peer = host.link.resume(channel)
    return peer !== undefined
  })
  const second = new NearbyPair(
    scope,
    false,
    reply.show,
    (channel) => guest.link.resume(channel) !== undefined,
  )
  expect(Peer.peers).toHaveLength(1)
  for (const frame of await offer.frames) {
    second.scan(frame)
  }
  for (const frame of await reply.frames) {
    first.scan(frame)
  }
  const [a, b] = Peer.peers as [Peer, Peer]
  // Opening the offerer's channel is possible only once it has accepted the answer.
  const accepted = Promise.withResolvers<void>()
  a.setRemoteDescription = async () => accepted.resolve()
  await accepted.promise
  a.channel.readyState = 'open'
  a.channel.onopen()
  b.ondatachannel({ channel: b.channel })
  first.close()
  second.close()
  expect(peer).toBe(2)
  expect(host.on.nearby).toHaveBeenLastCalledWith({ state: 'available', count: 1 })
  host.link.allow(true)
  expect(host.on.nearby).toHaveBeenLastCalledWith({ state: 'direct', count: 1 })
  const data = Uint8Array.of(1, 9)
  host.link.send(1, data)
  expect(host.socket.take().peer).toBe(1)
  host.link.send(2, data)
  a.deliver(b)
  expect(guest.on.packet).toHaveBeenCalledWith(0, data)
  guest.link.send(0, data)
  b.deliver(a)
  expect(host.on.packet).toHaveBeenCalledWith(2, data)
  b.channel.onclose()
  expect(guest.on.retrying).toHaveBeenCalledTimes(2)
  expect(Socket.last).not.toBe(guest.socket)
})

test('a cancelled or expired scan closes its peer', () => {
  const show = mock((_step: PairProgress) => {})
  const unused = mock(() => false)
  const cancelled = new NearbyPair(scope, true, show, unused)
  cancelled.close()
  const expired = new NearbyPair(scope, true, show, unused)
  jest.advanceTimersByTime(90000)
  expect(show.mock.calls).toEqual([['failed']])
  expect(Peer.peers.every((p) => p.close.mock.calls.length === 1)).toBe(true)
  expect(unused).not.toHaveBeenCalled()
  expired.close()
  const pair = { event: 'nearby.pair', purpose: 'return', role: 'host', scanned: false }
  expect(told()).toMatchObject([
    { ...pair, result: 'cancelled' },
    { ...pair, result: 'timeout' },
  ])
})

test('a guest keeps the socket when it returns before the scanned channel opens', async () => {
  const guest = open(false)
  guest.socket.onclose({ code: 1006 })
  const reply = progress()
  const pair = new NearbyPair(
    scope,
    false,
    reply.show,
    (channel) => guest.link.resume(channel) !== undefined,
  )
  const offer = await makeCode(scope, 'offer')
  pair.scan(offer.frames[0]!)
  await reply.frames
  jest.advanceTimersByTime(500)
  expect(Socket.last).not.toBe(guest.socket)
  Socket.last.event({ type: 'ready' })
  const peer = Peer.peers[0]!
  peer.ondatachannel({ channel: peer.channel })
  expect(peer.close).toHaveBeenCalledTimes(1)
  expect(reply.show).toHaveBeenLastCalledWith('failed')
  expect(guest.link.send(0, Uint8Array.of(1, 2))).toBe(true)
  expect(Socket.last.take().peer).toBe(0)
})

test('the host opens locally before its socket and keeps the table after failed retries', async () => {
  await createHost(
    { code: scope.table, secret: 'c'.repeat(64) },
    { name: 'Ann', format: 'constructed' },
  )
  const event = mock(() => {})
  const over = mock(() => {})
  const forwarding = mock((_available: boolean) => {})
  const host = new OwnedLink(scope.table, 1, () => 0, {
    event,
    over,
    forwarding,
    packet: () => {},
    retrying: () => {},
  })
  host.open()
  try {
    expect(event).toHaveBeenCalledTimes(1)
    for (let i = 0; i <= triesEvery(3_000); i++) {
      Socket.last.onclose({ code: 1006 })
      jest.advanceTimersByTime(3000)
    }
    expect(over).not.toHaveBeenCalled()
    expect(forwarding).toHaveBeenLastCalledWith(false)
    Socket.last.event({ type: 'ready' })
    expect(forwarding).toHaveBeenCalledWith(true)
    expect(event).toHaveBeenCalledTimes(1)
    host.command({ type: 'name', name: 'Host' })
    expect(event).toHaveBeenCalledTimes(2)
  } finally {
    host.close()
  }
})

test('a late scan cannot evict the player who already returned to the host by socket', async () => {
  const code = scope.table
  await createHost({ code, secret: 'c'.repeat(64) }, { name: 'Ann', format: 'constructed' })
  const host = new OwnedLink(code, 1, () => 1, {
    event: () => {},
    packet: () => {},
    retrying: () => {},
    over: () => {},
  })
  host.open()
  try {
    const socket = Socket.last
    socket.event({ type: 'ready' })
    const join = (peer: number, confirmed: boolean) => {
      socket.event({ type: 'joined', peer })
      socket.packet(peer, lobbyBytes({ credential: scope.credential, confirmed }))
    }
    join(1, false)
    const deck = { name: 'Test', list: '60 Forest' }
    host.command({ type: 'deck', deck })
    socket.packet(1, lobbyBytes({ type: 'deck', deck }))
    socket.packet(1, lobbyBytes({ type: 'ready', ready: true }))
    host.command({ type: 'start' })
    host.command({ type: 'started', game: 1 })
    socket.event({ type: 'left', peer: 1 })
    const offer = progress()
    const pair = host.pairNearby(2, 1, offer.show)!
    expect(pair).toBeDefined()
    const reader = new CodeReader()
    const scanned = (await offer.frames).map((frame) => reader.read(frame)).at(-1)!.code!
    const answer = await makeCode({ ...scope, game: 1 }, 'answer', scanned.id)
    const peer = Peer.peers[0]!
    const accepted = Promise.withResolvers<void>()
    peer.setRemoteDescription = async () => accepted.resolve()
    for (const frame of answer.frames) {
      pair.scan(frame)
    }
    await accepted.promise
    join(2, true)
    socket.sent.length = 0
    peer.channel.readyState = 'open'
    peer.channel.onopen()
    expect(offer.show).toHaveBeenLastCalledWith('failed')
    expect(peer.close).toHaveBeenCalledTimes(1)
    expect(socket.sent).toHaveLength(0)
    host.send(2, { kind: 'frame', game: 1, bytes: Uint8Array.of(42) })
    expect(socket.take().peer).toBe(2)
  } finally {
    host.close()
  }
})

async function scanOwnedInvite() {
  jest.useRealTimers()
  const code = scope.table
  await createHost({ code, secret: 'c'.repeat(64) }, { name: 'Ann', format: 'constructed' })
  const hostEvent = mock((_event: TableEvent) => {})
  const guestEvent = mock((_event: TableEvent) => {})
  const callbacks = { packet: () => {}, retrying: () => {}, over: () => {} }
  const host = new OwnedLink(code, 1, () => 0, { ...callbacks, event: hostEvent })
  const guest = new OwnedLink(code, 1, () => 0, { ...callbacks, event: guestEvent })
  inviteLinks.push(host, guest)
  host.open()
  const socket = Socket.last
  const hostStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')!
  const guestStorage = memoryStorage()
  async function asGuest<T>(run: () => T) {
    Object.defineProperty(globalThis, 'localStorage', { ...hostStorage, value: guestStorage })
    try {
      return await run()
    } finally {
      Object.defineProperty(globalThis, 'localStorage', hostStorage)
    }
  }

  const offer = progress()
  const reply = progress()
  const connected = mock(() => {})
  const first = host.inviteNearby(offer.show, connected)!
  const second = scanNearbyInvite(reply.show, async (address) => {
    expect(address).toBe(code)
    const ticket = await asGuest(() => guestTicket(address, 1, true))
    return (channel) => guest.joinNearby(channel, ticket)
  })
  invites.push(first, second)
  for (const frame of await offer.frames) {
    second.scan(frame)
  }
  const frames = await reply.frames
  const [hostPeer, guestPeer] = Peer.peers as [Peer, Peer]
  const accepted = Promise.withResolvers<void>()
  hostPeer.setRemoteDescription = async () => accepted.resolve()
  for (const frame of frames) {
    first.scan(frame)
  }
  await accepted.promise
  function openHostChannel() {
    hostPeer.channel.readyState = 'open'
    hostPeer.channel.onopen()
  }
  return {
    code,
    guest,
    socket,
    hostEvent,
    guestEvent,
    hostPeer,
    guestPeer,
    asGuest,
    offer,
    connected,
    openHostChannel,
  }
}

test('a fresh nearby scan seats a guest and confirms their ticket without the relay', async () => {
  const pair = await scanOwnedInvite()
  const { code, socket, hostEvent, guestEvent, hostPeer, guestPeer, asGuest } = pair
  const ticket = await asGuest(() => guestTicket(code, 1))
  expect(ticket.confirmed).toBe(false)
  expect(loadHost()?.lobby.seats[1]?.kind).toBe('open')
  pair.openHostChannel()
  await asGuest(() => guestPeer.ondatachannel({ channel: guestPeer.channel }))

  expect(guestEvent).not.toHaveBeenCalled()
  guestPeer.deliver(hostPeer)
  const seat = { seat: 2, kind: 'person', connected: true }
  expect(hostEvent).toHaveBeenLastCalledWith({
    type: 'table',
    table: expect.objectContaining({
      seats: expect.arrayContaining([expect.objectContaining(seat)]),
    }),
  })
  expect(loadHost()?.lobby.seats[1]?.owner).toBe(ticket.credential)
  await asGuest(() => hostPeer.deliver(guestPeer))
  expect(guestEvent).toHaveBeenLastCalledWith({
    type: 'table',
    table: expect.objectContaining({
      you: 2,
      seats: expect.arrayContaining([expect.objectContaining(seat)]),
    }),
  })
  expect(await asGuest(() => guestTicket(code, 1))).toEqual({ ...ticket, confirmed: true })
  expect(pair.guest.guestEntry).toBe('nearby')
  expect(pair.connected).toHaveBeenCalledTimes(1)
  const scan = { event: 'nearby.pair', purpose: 'join', scanned: true, result: 'connected' }
  const seated = { event: 'nearby.seat', purpose: 'join', result: 'seated', in_game: false }
  expect(told()).toMatchObject([
    { ...scan, role: 'host' },
    { ...scan, role: 'guest' },
    { ...seated, route: 'direct' },
  ])
  expect(tracked.mock.calls).toEqual([['guest-joined', { kind: 'table' }]])
  expect(Socket.last).toBe(socket)
  expect(socket.sent).toBeEmpty()
})

test('a fresh nearby scan fails if the last seat fills before the channel opens', async () => {
  const pair = await scanOwnedInvite()
  const { socket, hostEvent, guestEvent, hostPeer, connected, offer } = pair
  socket.event({ type: 'ready' })
  socket.event({ type: 'joined', peer: 1 })
  socket.packet(1, lobbyBytes({ credential: scope.credential, confirmed: false }))
  const seats = loadHost()?.lobby.seats
  const notices = hostEvent.mock.calls.length
  expect(seats?.[1]).toMatchObject({ kind: 'person', owner: scope.credential })

  pair.openHostChannel()
  expect(offer.show).toHaveBeenLastCalledWith('failed')
  expect(hostPeer.close).toHaveBeenCalledTimes(1)
  expect(connected).not.toHaveBeenCalled()
  expect(guestEvent).not.toHaveBeenCalled()
  expect(hostEvent).toHaveBeenCalledTimes(notices)
  expect(loadHost()?.lobby.seats).toEqual(seats)
  expect(tracked).not.toHaveBeenCalled()
})

async function guestRoom() {
  const room = new TableRoom(scope.table)
  room.open()
  for (let turn = 0; turn < 10; turn++) {
    await Promise.resolve()
  }
  return room
}

function hostSays(stage: string, last: TableState['last'] = null) {
  const seat = { kind: 'person', deck: null, ready: false, connected: true, link: 1, left: false }
  const empty = { ...seat, kind: 'closed', name: null, host: false, player: null }
  Socket.last.event({ type: 'ready' })
  Socket.last.packet(
    0,
    lobbyBytes({
      format: 'constructed',
      stage,
      game: stage === 'lobby' ? (last?.game ?? 0) : 1,
      you: 2,
      seats: [
        { ...seat, seat: 1, name: 'Ann', host: true, player: 1 },
        { ...seat, seat: 2, name: 'Bob', host: false, player: 2 },
        { ...empty, seat: 3 },
        { ...empty, seat: 4 },
      ],
      last,
      nearby: true,
    }),
  )
}

const tablePlay = (receipts = true) =>
  tablePacketBytes(2, {
    kind: 'play',
    game: 1,
    player: 2,
    format: 'constructed',
    matchId: 'match',
    ...(receipts && { receipts: true }),
  })

function offerPass(id: number) {
  greStore['applyBatch']({
    byteLength: 0,
    messages: [
      fullGameState(id, { turnInfo: { priorityPlayer: 2, decisionPlayer: 2 } }),
      availableActions(id, id, [{ actionType: ActionType.Pass }]),
    ],
  })
}

function guestFrames(socket: Socket) {
  return socket.sent.flatMap((value) => {
    if (typeof value === 'string') {
      return []
    }
    const { data } = readForwardPacket(value)
    if (data[0] === 0) {
      return []
    }
    const { packet } = readTablePacket(data.slice().buffer)
    return packet.kind === 'frame' ? [packet] : []
  })
}

const guestAnswers = (socket: Socket) =>
  guestFrames(socket).flatMap(({ answer }) => (answer === undefined ? [] : [answer]))

async function passReplies(socket: Socket) {
  const ids: number[] = []
  for (const { bytes } of guestFrames(socket)) {
    const wrapper = await decodeMessage('ClientToMatchServiceMessage', bytes)
    if (
      wrapper.clientToMatchServiceMessageType ===
        ClientToMatchServiceMessageType.ClientToGremessage &&
      wrapper.payload
    ) {
      const reply = await decodeMessage('ClientToGREMessage', wrapper.payload)
      if (reply.type === ClientMessageType.PerformActionResp && reply.respId !== undefined) {
        ids.push(reply.respId)
      }
    }
  }
  return ids
}

test('a returning guest is not left waiting for a reply to a send the socket refused', async () => {
  const room = await guestRoom()
  const play = tablePlay()
  const response = spyOn(GameAnalytics.prototype, 'responseSent')
  try {
    hostSays('playing')
    Socket.last.packet(0, play)
    Socket.last.onclose({ code: 1013 })
    jest.advanceTimersByTime(300)
    hostSays('playing')
    const socket = Socket.last
    socket.packet(0, play)
    expect(room.snapshot()).toMatchObject({ screen: 'game', link: 'open', rejoining: false })

    offerPass(1)
    expect(greStore.matchExitState().waitingOn).toBe('player')
    expect(greStore.canPass).toBe(true)

    // A click can reach the store before the socket's close callback reaches the room.
    socket.readyState = Socket.CLOSING
    const sent = socket.sent.length
    await greStore.passPriority()
    expect(socket.sent).toHaveLength(sent)
    expect({ responses: response.mock.calls.length, canPass: greStore.canPass }).toEqual({
      responses: 0,
      canPass: true,
    })
  } finally {
    response.mockRestore()
    room.dispose()
  }
})

test('a missing receipt rejoins once and accepts a fresh decision without resending the answer', async () => {
  const room = await guestRoom()
  try {
    hostSays('playing')
    const first = Socket.last
    first.packet(0, tablePlay())
    offerPass(1)
    await greStore.passPriority()
    expect(guestAnswers(first)).toEqual([1])
    const oldBoard = room.snapshot().gameKey
    greStore['applyBatch']({ byteLength: 0, messages: [fullGameState(2, {})] })

    jest.advanceTimersByTime(5_000)
    const second = Socket.last
    expect(second).not.toBe(first)
    expect(room.snapshot()).toMatchObject({ link: 'retrying', rejoining: true })
    hostSays('playing') // Relay reachable, but the host has not yet dealt the guest back in.
    jest.advanceTimersByTime(20_000)
    expect(Socket.last).toBe(second)
    expect(room.snapshot().rejoining).toBe(true)
    expect(guestAnswers(second)).toEqual([])
    expect(await passReplies(second)).toEqual([])
    expect(guestAnswers(first)).toEqual([1])

    // The host may already have applied answer 1. Only its new projection can offer action 2.
    second.packet(0, tablePlay())
    expect(room.snapshot().rejoining).toBe(false)
    expect(room.snapshot().gameKey).not.toBe(oldBoard)
    offerPass(2)
    expect(greStore.canPass).toBe(true)
    await greStore.passPriority()
    expect(guestAnswers(second)).toEqual([2])
    first.packet(0, tablePacketBytes(2, { kind: 'receipt', game: 1, answer: 1 }))
    second.packet(0, tablePacketBytes(2, { kind: 'receipt', game: 1, answer: 1 }))
    jest.advanceTimersByTime(5_000)
    expect(Socket.last).not.toBe(second)
    expect(guestAnswers(second)).toEqual([2])
    expect(await passReplies(first)).toEqual([1])
    expect(await passReplies(second)).toEqual([2])
  } finally {
    room.dispose()
  }
})

test('an advanced decision or final table result makes a missing receipt harmless', async () => {
  const room = await guestRoom()
  try {
    hostSays('playing')
    const socket = Socket.last
    socket.packet(0, tablePlay())
    offerPass(1)
    await greStore.passPriority()
    offerPass(2)
    jest.advanceTimersByTime(5_000)
    expect(Socket.last).toBe(socket)
    expect(greStore.canPass).toBe(true)
    await greStore.passPriority()
    jest.advanceTimersByTime(1_000)
    hostSays('lobby', { how: 'draw', game: 1 })
    jest.advanceTimersByTime(4_000)
    expect(Socket.last).toBe(socket)
    expect(room.snapshot().screen).toBe('game') // Keep the normal window for terminal frames.
    expect(await passReplies(socket)).toEqual([1, 2])
  } finally {
    room.dispose()
  }
})

for (const receipts of [true, false]) {
  test(`a slow engine does not rejoin with ${receipts ? 'a host receipt' : 'an older host'}`, async () => {
    const room = await guestRoom()
    try {
      hostSays('playing')
      const socket = Socket.last
      socket.packet(0, tablePlay(receipts))
      offerPass(1)
      const sent = socket.sent.length
      await greStore.passPriority()
      expect(socket.sent.length).toBeGreaterThan(sent)
      expect(guestAnswers(socket)).toEqual(receipts ? [1] : [])
      if (receipts) {
        socket.packet(0, tablePacketBytes(2, { kind: 'receipt', game: 1, answer: 1 }))
      }
      jest.advanceTimersByTime(20_000)
      expect(Socket.last).toBe(socket)
      expect(room.snapshot().rejoining).toBe(false)
      expect(greStore.canPass).toBe(false) // A receipt is not an engine decision.
    } finally {
      room.dispose()
    }
  })
}

test('a host return cancels the old answer deadline; a hidden guest gets a fresh receipt window', async () => {
  const room = await guestRoom()
  let visibility: DocumentVisibilityState = 'visible'
  Object.defineProperty(document, 'visibilityState', { get: () => visibility })
  const show = (state: DocumentVisibilityState) => {
    visibility = state
    document.dispatchEvent(new Event('visibilitychange'))
  }
  try {
    hostSays('playing')
    const first = Socket.last
    first.packet(0, tablePlay())
    offerPass(1)
    await greStore.passPriority()
    jest.advanceTimersByTime(3_000)
    first.onclose({ code: 1013 })
    jest.advanceTimersByTime(300)
    hostSays('playing')
    const second = Socket.last
    second.packet(0, tablePlay())
    jest.advanceTimersByTime(2_000)
    expect(Socket.last).toBe(second)
    offerPass(2)
    await greStore.passPriority()

    show('hidden')
    jest.advanceTimersByTime(20_000)
    expect(Socket.last).toBe(second)
    show('visible')
    second.event({ type: 'pong' })
    second.packet(0, tablePacketBytes(2, { kind: 'receipt', game: 1, answer: 2 }))
    jest.advanceTimersByTime(6_000)
    expect(Socket.last).toBe(second)
    expect(guestAnswers(first)).toEqual([1])
    expect(guestAnswers(second)).toEqual([2])
  } finally {
    room.dispose()
  }
})

test('a guest tells of each wait for a seat, each try for a direct route and the route of a game', async () => {
  const room = await guestRoom()
  hostSays('lobby')
  hostSays('lobby')
  room.tryNearby()
  jest.advanceTimersByTime(15_000)
  Socket.last.onclose({ code: 1006 })
  jest.advanceTimersByTime(300)
  Socket.last.onclose({ code: 1006 })
  jest.advanceTimersByTime(3_000)
  hostSays('playing')
  Socket.last.onclose({ code: 1006 })
  room.leave()
  jest.advanceTimersByTime(300)
  Socket.last.onclose({ code: 1006 })
  jest.advanceTimersByTime(3_000)
  hostSays('playing')
  expect(room.snapshot().end).toBe('left')
  const wait = { event: 'nearby.seat' }
  const again = { ...wait, purpose: 'reconnect', previous: 'forwarded' }
  expect(told()).toMatchObject([
    { ...wait, purpose: 'join', result: 'seated', route: 'forwarded', in_game: false },
    { event: 'nearby.upgrade', result: 'fallback' },
    { ...again, result: 'seated', route: 'forwarded', in_game: true },
    { event: 'game.failed', reason: 'connection', route: 'forwarded' },
    { ...again, result: 'left' },
  ])
  expect(tracked.mock.calls).toEqual([['guest-joined', { kind: 'table' }]])
})

test('restoring a saved guest seat does not count a join', async () => {
  confirmSeat(scope.table, 1, await guestTicket(scope.table, 1))
  await guestRoom()
  hostSays('lobby')
  expect(told()).toMatchObject([{ purpose: 'return', result: 'seated' }])
  expect(tracked).not.toHaveBeenCalled()
})

test('leaving during a try for a direct route ends the try', async () => {
  const room = await guestRoom()
  hostSays('lobby')
  room.tryNearby()
  room.leave()
  expect(told().slice(1)).toMatchObject([{ event: 'nearby.upgrade', result: 'interrupted' }])
})

test('a guest whose browser cannot save the seat tells of a failed join', async () => {
  localStorage.setItem = () => {
    throw new Error('full')
  }
  await guestRoom()
  expect(told()[0]).toMatchObject({
    event: 'nearby.seat',
    purpose: 'join',
    result: 'failed',
    reason: 'lost',
  })
})

test('a guest tells why a new seat or a saved seat was refused', async () => {
  await guestRoom()
  Socket.last.onclose({ code: TABLE_CLOSE.full })
  confirmSeat(scope.table, 1, await guestTicket(scope.table, 1))
  await guestRoom()
  Socket.last.onclose({ code: TABLE_CLOSE.removed })

  expect(told()).toMatchObject([
    { event: 'nearby.seat', purpose: 'join', result: 'failed', reason: 'full' },
    { event: 'nearby.seat', purpose: 'return', result: 'failed', reason: 'removed' },
  ])
  expect(tracked).not.toHaveBeenCalled()
})

test('a guest tells why reconnecting to a seat failed', async () => {
  await guestRoom()
  hostSays('lobby')
  Socket.last.onclose({ code: 1006 })
  jest.advanceTimersByTime(300)
  Socket.last.event({ type: 'ready' })
  Socket.last.packet(0, lobbyBytes({}))

  expect(told().slice(1)).toMatchObject([
    {
      event: 'nearby.seat',
      purpose: 'reconnect',
      previous: 'forwarded',
      result: 'failed',
      reason: 'protocol',
    },
  ])
})

test('a page closed during a scan tells of it once', () => {
  const show = mock((_: PairProgress) => {})
  const attempt = scanNearbyInvite(show, () => Promise.resolve(undefined))
  globalThis.dispatchEvent(new Event('pagehide'))
  attempt.close()
  expect(told()).toMatchObject([
    { event: 'nearby.pair', purpose: 'join', role: 'guest', scanned: false, result: 'cancelled' },
  ])
  expect(show).toHaveBeenLastCalledWith('failed')
})
