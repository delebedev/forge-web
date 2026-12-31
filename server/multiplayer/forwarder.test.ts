import { afterEach, beforeEach, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import {
  FORWARD_SOCKET,
  forwardPacket,
  readForwardPacket,
  type ForwardRequest,
} from '../contract/forward-wire.ts'
import { TABLE_CLOSE } from '../contract/table-wire.ts'
import { browser, relay, server, start, stop, until } from './test/table-pages.ts'

const ORIGIN = 'http://127.0.0.1:5173'
const secret = '4'.repeat(64)
const code = createHash('sha256').update(secret).digest('hex').slice(0, 40)
const host = { type: 'host', code, secret } as const
const guest = { type: 'join', code } as const

beforeEach(() => start())
afterEach(stop)

function socket(cookie: string, request: ForwardRequest, origin = ORIGIN) {
  const ClientWebSocket = WebSocket as unknown as {
    new (url: string, options: Bun.WebSocketOptions): WebSocket
  }
  const ws = new ClientWebSocket(server.base.replace('http:', 'ws:') + FORWARD_SOCKET, {
    headers: { Origin: origin, Cookie: cookie },
  })
  ws.binaryType = 'arraybuffer'
  const send = (message: ForwardRequest) => ws.send(JSON.stringify(message))
  const closed = new Promise<number>((resolve) => {
    ws.onclose = (event) => resolve(event.code)
  })
  const inbox: unknown[] = []
  ws.onopen = () => send(request)
  ws.onmessage = ({ data }) => {
    if (typeof data === 'string') {
      inbox.push(JSON.parse(data))
    } else {
      const packet = readForwardPacket(new Uint8Array(data as ArrayBuffer))
      inbox.push([packet.peer, ...packet.data])
    }
  }
  async function next() {
    await until(() => inbox.length > 0)
    return inbox.shift()
  }
  return {
    send,
    next,
    closed,
    packet: (to: number, ...bytes: number[]) => ws.send(forwardPacket(to, Uint8Array.from(bytes))),
  }
}

async function connected(request: ForwardRequest, cookie?: string) {
  const page = socket(cookie ?? (await browser()), request)
  expect(await page.next()).toEqual({ type: 'ready' })
  return page
}

test('only the host can register the address, even on an empty server', async () => {
  const cookie = await browser()
  const wrong = { ...host, secret: '8'.repeat(64) }
  expect(await socket(cookie, wrong).closed).toBe(TABLE_CLOSE.protocol)
  expect(await socket(cookie, guest).closed).toBe(1013)
  const owner = await connected(host)
  expect(await socket(cookie, wrong).closed).toBe(TABLE_CLOSE.protocol)
  const friend = await connected(guest)
  expect(await owner.next()).toEqual({ type: 'joined', peer: 1 })
  relay.stop()
  expect(await friend.closed).toBe(1012)
  expect(await owner.closed).toBe(1012)
  void server.stop()
  start()
  expect(await socket(cookie, wrong).closed).toBe(TABLE_CLOSE.protocol)
  const restored = await connected(host)
  await connected(guest)
  expect(await restored.next()).toEqual({ type: 'joined', peer: 1 })
})

test('guests reach only their host, and only the chosen link gets the answer', async () => {
  const owner = await connected(host)
  const a = await connected(guest)
  const b = await connected(guest)
  expect(await owner.next()).toEqual({ type: 'joined', peer: 1 })
  expect(await owner.next()).toEqual({ type: 'joined', peer: 2 })

  b.packet(0, 0, 4, 255)
  expect(await owner.next()).toEqual([2, 0, 4, 255])
  owner.packet(2, 3, 2)
  expect(await b.next()).toEqual([0, 3, 2])
  a.send({ type: 'ping' })
  expect(await a.next()).toEqual({ type: 'pong' })
  a.packet(2, 3)
  expect(await a.closed).toBe(TABLE_CLOSE.protocol)
  expect(await owner.next()).toEqual({ type: 'left', peer: 1 })

  const c = await connected(guest)
  expect(await owner.next()).toEqual({ type: 'joined', peer: 3 })
  owner.packet(1, 4)
  owner.packet(3, 5)
  expect(await c.next()).toEqual([0, 5])
  owner.send({ type: 'drop', peer: 2, reason: 'removed' })
  expect(await b.closed).toBe(TABLE_CLOSE.removed)
  expect(await owner.next()).toEqual({ type: 'left', peer: 2 })
  c.send({ type: 'drop', peer: 3, reason: 'removed' })
  expect(await c.closed).toBe(TABLE_CLOSE.protocol)
})

test('a returning host detaches the old page and its guests before accepting new links', async () => {
  const cookie = await browser()
  const old = await connected(host, cookie)
  const first = await connected(guest)
  const fresh = await connected(host, cookie)
  expect(await old.closed).toBe(TABLE_CLOSE.hosting)
  expect(await first.closed).toBe(1013)
  const otherSecret = '5'.repeat(64)
  const otherCode = createHash('sha256').update(otherSecret).digest('hex').slice(0, 40)
  const other = socket(cookie, { type: 'host', code: otherCode, secret: otherSecret })
  expect(await other.closed).toBe(TABLE_CLOSE.hosting)
  const second = await connected(guest)
  expect(await fresh.next()).toEqual({ type: 'joined', peer: 1 })
  second.packet(0, 7)
  expect(await fresh.next()).toEqual([1, 7])
})

test('forwarding requires the friends cookie and allowed origin', async () => {
  expect(await socket('', host).closed).toBe(1002)
  expect(await socket(await browser(), host, 'http://elsewhere.example').closed).toBe(1002)
})

test('a channel bounds guest links and frees space when a link closes', async () => {
  const owner = await connected(host)
  for (let peer = 1; peer <= 8; peer++) {
    await connected(guest)
    expect(await owner.next()).toEqual({ type: 'joined', peer })
  }
  expect(await socket(await browser(), guest).closed).toBe(TABLE_CLOSE.full)
  owner.send({ type: 'drop', peer: 4, reason: 'elsewhere' })
  expect(await owner.next()).toEqual({ type: 'left', peer: 4 })
  await connected(guest)
  expect(await owner.next()).toEqual({ type: 'joined', peer: 9 })
})
