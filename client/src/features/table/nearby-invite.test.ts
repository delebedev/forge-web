import { afterEach, beforeEach, expect, jest, mock, test } from 'bun:test'
import type { NearbyChannel } from './nearby-channel'
import { CodeReader, makeInviteFrames, newCodeId, readInviteFrames } from './nearby-code'
import { offerNearbyInvite, scanNearbyInvite } from './nearby-invite'
import type { AdoptNearbyChannel, PairAttempt, PairProgress } from './nearby-pair'

const TABLE = '1'.repeat(40)
const OFFER = 'test offer'
const ANSWER = 'test answer'

class Peer {
  static readonly created: Peer[] = []
  readonly channel = {
    label: 'forge-table',
    ordered: true,
    readyState: 'connecting',
    bufferedAmount: 0,
    send: mock((_frame: Uint8Array<ArrayBuffer>) => {}),
    close() {},
    onopen() {},
    onclose() {},
    onmessage(_event: { data: ArrayBuffer }) {},
  }
  readonly accepted = Promise.withResolvers<RTCSessionDescriptionInit>()
  iceGatheringState = 'complete'
  ondatachannel = (_event: { channel: Peer['channel'] }) => {}
  private answer = false

  constructor(options: RTCConfiguration) {
    expect(options.iceServers).toEqual([])
    Peer.created.push(this)
  }

  get localDescription() {
    const description = this.answer
      ? { type: 'answer', sdp: ANSWER }
      : { type: 'offer', sdp: OFFER }
    return { ...description, toJSON: () => description }
  }

  createDataChannel() {
    return this.channel
  }

  async setLocalDescription() {}

  async setRemoteDescription(remote: RTCSessionDescriptionInit) {
    this.answer = remote.type === 'offer'
    this.accepted.resolve(remote)
  }

  open() {
    if (this.answer) {
      this.ondatachannel({ channel: this.channel })
    }
    this.channel.readyState = 'open'
    this.channel.onopen()
  }

  deliver(to: Peer) {
    const [frame] = this.channel.send.mock.calls.shift()!
    to.channel.onmessage({ data: frame.buffer })
  }

  close = mock(() => {})
}

const globals = ['RTCPeerConnection', 'WebSocket'] as const
let previous: (PropertyDescriptor | undefined)[]
const attempts: PairAttempt[] = []
const channels: NearbyChannel[] = []

beforeEach(() => {
  Peer.created.length = 0
  previous = globals.map((key) => Object.getOwnPropertyDescriptor(globalThis, key))
  const values = {
    RTCPeerConnection: Peer,
    WebSocket: class {
      constructor() {
        throw new Error('No network service')
      }
    },
  }
  for (const key of globals) {
    Object.defineProperty(globalThis, key, { configurable: true, value: values[key] })
  }
})

afterEach(() => {
  for (const attempt of attempts.splice(0)) {
    attempt.close()
  }
  for (const channel of channels.splice(0)) {
    channel.close()
  }
  jest.useRealTimers()
  globals.forEach((key, i) => {
    const descriptor = previous[i]
    if (descriptor) {
      Object.defineProperty(globalThis, key, descriptor)
    } else {
      Reflect.deleteProperty(globalThis, key)
    }
  })
})

function progress() {
  const frames = Promise.withResolvers<string[]>()
  const show = mock((step: PairProgress) => {
    if (Array.isArray(step)) {
      frames.resolve(step)
    } else if (step === 'failed') {
      frames.reject(new Error('The scan failed before displaying its code'))
    }
  })
  return { frames: frames.promise, show }
}

test('the two scans open a direct channel, then the new guest sends a ticket privately', async () => {
  const host = progress()
  const guest = progress()
  const ticket = new TextEncoder().encode('guest credential')
  const receive = mock((_message: Uint8Array) => {})
  const adopt = mock((channel: NearbyChannel) => {
    channels.push(channel)
    channel.handoff({ packet: receive, closed: () => {} })
    // The scanner can be dismissed by a synchronous lobby update during adoption.
    offer.close()
    return true
  })
  const prepare = mock(async (_table: string): Promise<AdoptNearbyChannel> => (channel) => {
    channels.push(channel)
    channel.handoff({ packet: () => {}, closed: () => {} })
    return channel.send(ticket)
  })
  const offer = offerNearbyInvite(TABLE, host.show, adopt)
  const reply = scanNearbyInvite(guest.show, prepare)
  attempts.push(offer, reply)

  const offerFrames = await host.frames
  const offerReader = new CodeReader('FNO1')
  const seenOffer = offerFrames.map((frame) => offerReader.read(frame)).at(-1)!.code!
  expect(JSON.parse(await readInviteFrames(seenOffer))).toEqual({ table: TABLE, sdp: OFFER })
  for (const frame of offerFrames) {
    reply.scan(frame)
  }
  const replyFrames = await guest.frames
  expect(prepare.mock.calls).toEqual([[TABLE]])
  const replyReader = new CodeReader('FNA1')
  const seenReply = replyFrames.map((frame) => replyReader.read(frame)).at(-1)!.code!
  expect(seenReply.id).toBe(seenOffer.id)
  expect(await readInviteFrames(seenReply)).toBe(ANSWER)
  expect(offer.scan(offerFrames[0]!)).toBeTruthy()
  for (const frame of replyFrames) {
    offer.scan(frame)
  }

  const [a, b] = Peer.created as [Peer, Peer]
  expect(await b.accepted.promise).toEqual({ type: 'offer', sdp: OFFER })
  expect(await a.accepted.promise).toEqual({ type: 'answer', sdp: ANSWER })
  expect(adopt).not.toHaveBeenCalled()
  expect(b.channel.send).not.toHaveBeenCalled()
  a.open()
  b.open()
  a.channel.onopen()
  b.channel.onopen()
  expect(adopt).toHaveBeenCalledTimes(1)
  expect(receive).not.toHaveBeenCalled()
  b.deliver(a)
  expect(receive.mock.calls).toEqual([[ticket]])
  expect(a.close).not.toHaveBeenCalled()
})

test('a reply from an older offer cannot replace the current answer', async () => {
  const old = progress()
  const current = progress()
  const oldOffer = offerNearbyInvite(TABLE, old.show, () => false)
  const currentOffer = offerNearbyInvite(TABLE, current.show, () => false)
  attempts.push(oldOffer, currentOffer)

  const reader = new CodeReader('FNO1')
  const first = (await old.frames).map((frame) => reader.read(frame)).at(-1)!.code!
  const second = (await current.frames).map((frame) => reader.read(frame)).at(-1)!.code!
  for (const frame of await makeInviteFrames('FNA1', first.id, ANSWER)) {
    expect(currentOffer.scan(frame)).toBeTruthy()
  }
  expect(current.show).not.toHaveBeenCalledWith('connecting')
  for (const frame of await makeInviteFrames('FNA1', second.id, ANSWER)) {
    currentOffer.scan(frame)
  }
  expect(await Peer.created[1]!.accepted.promise).toEqual({ type: 'answer', sdp: ANSWER })
})

test('cancel while preparing the seat cannot start a peer or emit a reply', async () => {
  const guest = progress()
  const preparing = Promise.withResolvers<void>()
  const prepared = Promise.withResolvers<AdoptNearbyChannel>()
  const adopt = mock(() => false)
  const reply = scanNearbyInvite(guest.show, () => {
    preparing.resolve()
    return prepared.promise
  })
  attempts.push(reply)

  for (const frame of await makeInviteFrames(
    'FNO1',
    newCodeId(),
    JSON.stringify({ table: TABLE, sdp: OFFER }),
  )) {
    reply.scan(frame)
  }
  await preparing.promise
  reply.close()
  prepared.resolve(adopt)
  await prepared.promise
  expect(Peer.created).toBeEmpty()
  expect(guest.show.mock.calls).toEqual([['connecting']])
  expect(adopt).not.toHaveBeenCalled()
})

test('an expired offer closes its peer and ignores a late answer', async () => {
  jest.useFakeTimers()
  const host = progress()
  const adopt = mock(() => true)
  const offer = offerNearbyInvite(TABLE, host.show, adopt)
  attempts.push(offer)
  const reader = new CodeReader('FNO1')
  const code = (await host.frames).map((frame) => reader.read(frame)).at(-1)!.code!
  jest.advanceTimersByTime(90_000)
  for (const frame of await makeInviteFrames('FNA1', code.id, ANSWER)) {
    offer.scan(frame)
  }
  expect(host.show).toHaveBeenLastCalledWith('failed')
  expect(Peer.created[0]!.close).toHaveBeenCalledTimes(1)
  expect(adopt).not.toHaveBeenCalled()
})
