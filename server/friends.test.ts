import { afterEach, expect, setSystemTime, test } from 'bun:test'
import { FriendRoomSchema } from './contract/wire-schemas.ts'
import { testServer } from './test/test-support.ts'

const ORIGIN = 'http://127.0.0.1:5173'
const ROOM_PATH = '/api/friends/rooms'
const STATUS_PATH = '/api/friends/status'
let server: ReturnType<typeof testServer>

afterEach(() => {
  setSystemTime()
  void server.stop()
})

function start() {
  server = testServer({}, { friendsPreviewOrigin: ORIGIN })
}

const invite = (cookie?: string, origin = ORIGIN) =>
  server.request(ROOM_PATH, {
    method: 'POST',
    headers: { Origin: origin, ...(cookie ? { Cookie: cookie } : {}) },
  })

async function create(codeCookie: string) {
  const response = await invite(codeCookie)
  expect(response.status).toBe(201)
  expect(response.headers.get('Cache-Control')).toBe('no-store')
  return FriendRoomSchema.parse(await response.json())
}

function socket(code: string, cookie?: string, origin = ORIGIN) {
  const url = server.base.replace('http:', 'ws:') + '/api/friends/socket/' + code
  const ClientWebSocket = WebSocket as unknown as {
    new (url: string, options: Bun.WebSocketOptions): WebSocket
  }
  const ws = new ClientWebSocket(url, {
    headers: { Origin: origin, ...(cookie ? { Cookie: cookie } : {}) },
  })
  ws.binaryType = 'arraybuffer'
  const messages: Array<ArrayBuffer | string> = []
  const waiters: Array<(data: ArrayBuffer | string) => void> = []
  ws.addEventListener('message', ({ data }) => {
    const waiter = waiters.shift()
    if (waiter) {
      waiter(data)
    } else {
      messages.push(data)
    }
  })
  return {
    ws,
    closed: new Promise<CloseEvent>((resolve) => ws.addEventListener('close', resolve)),
    async receive() {
      return (
        messages.shift() ?? new Promise<ArrayBuffer | string>((resolve) => waiters.push(resolve))
      )
    },
  }
}

test('the relay is disabled by default', async () => {
  server = testServer()
  const { cookie } = await server.signIn()
  expect((await server.request(STATUS_PATH)).status).toBe(404)
  expect((await invite(cookie)).status).toBe(404)
  expect((await socket('unknown', cookie).closed).code).toBe(1002)
})

test('status works before sign-in and creation needs a real account and the preview origin', async () => {
  start()
  const status = await server.request(STATUS_PATH, { headers: { Host: new URL(ORIGIN).host } })
  expect(status.status).toBe(200)
  expect(await status.json()).toEqual({ enabled: true })
  expect((await server.request(STATUS_PATH)).status).toBe(404)
  const { cookie } = await server.signIn()
  const guest = await server.signIn('guest@guest.local')
  expect((await invite()).status).toBe(401)
  expect((await invite(guest.cookie)).status).toBe(401)
  expect((await invite(cookie, 'http://elsewhere.example')).status).toBe(403)
  const room = await create(cookie)
  expect((await socket(room.code).closed).code).toBe(1002)
  expect((await socket(room.code, guest.cookie).closed).code).toBe(1002)
  expect((await socket(room.code, cookie, 'http://elsewhere.example').closed).code).toBe(1002)
  const host = socket(room.code, cookie)
  expect(await host.receive()).toBe('{"type":"ready","role":"host"}')
  expect((await invite(cookie)).status).toBe(409)
  host.ws.close()
})

test('pairs once, relays opaque binary both ways, reattaches the same account, and ends with host', async () => {
  start()
  const host = await server.signIn('host@example.test')
  const guest = await server.signIn('friend@example.test')
  const other = await server.signIn('other@example.test')
  const { code } = await create(host.cookie)
  expect((await socket(code, guest.cookie).closed).code).toBe(1002)

  const hosting = socket(code, host.cookie)
  expect(await hosting.receive()).toBe('{"type":"ready","role":"host"}')
  expect((await socket(code, host.cookie).closed).code).toBe(1002)
  const joining = socket(code, guest.cookie)
  expect(await joining.receive()).toBe('{"type":"ready","role":"guest"}')
  expect(await joining.receive()).toBe('{"type":"peer-joined"}')
  expect(await hosting.receive()).toBe('{"type":"peer-joined"}')
  expect((await socket(code, guest.cookie).closed).code).toBe(1002)
  expect((await socket(code, other.cookie).closed).code).toBe(1002)

  const outbound = Uint8Array.of(0, 255, 12)
  const inbound = Uint8Array.of(255, 0, 19)
  hosting.ws.send(outbound)
  joining.ws.send(inbound)
  expect(await joining.receive()).toEqual(outbound.buffer)
  expect(await hosting.receive()).toEqual(inbound.buffer)
  hosting.ws.send(new Uint8Array())
  expect(await joining.receive()).toEqual(new ArrayBuffer(0))

  joining.ws.send('{"type":"peer-joined"}')
  expect((await joining.closed).code).toBe(1003)
  expect(await hosting.receive()).toBe('{"type":"peer-left"}')
  expect((await socket(code, other.cookie).closed).code).toBe(1002)
  hosting.ws.send(outbound)
  setSystemTime(Date.now() + 31_000)
  const secondSession = await server.signIn('friend@example.test')
  const rejoining = socket(code, secondSession.cookie)
  expect(await rejoining.receive()).toBe('{"type":"ready","role":"guest"}')
  expect(await rejoining.receive()).toBe('{"type":"peer-joined"}')
  expect(await hosting.receive()).toBe('{"type":"peer-joined"}')
  hosting.ws.send(inbound)
  expect(await rejoining.receive()).toEqual(inbound.buffer)

  hosting.ws.close()
  const close = await rejoining.closed
  expect(close.code).toBe(4001)
  expect(close.reason).toBe('Host left')
  expect((await socket(code, host.cookie).closed).code).toBe(1002)
})

test('rejects a first join at 30 minutes and reconnect at 10 minutes absent', async () => {
  start()
  const startTime = Date.now()
  const host = await server.signIn('host@example.test')
  const guest = await server.signIn('friend@example.test')

  const first = await create(host.cookie)
  expect(first.expiresAt).toBeGreaterThanOrEqual(startTime + 30 * 60_000)
  const waiting = socket(first.code, host.cookie)
  expect(await waiting.receive()).toBe('{"type":"ready","role":"host"}')
  setSystemTime(first.expiresAt)
  expect((await socket(first.code, guest.cookie).closed).code).toBe(1002)
  expect((await waiting.closed).code).toBe(4002)

  const { code, expiresAt } = await create(host.cookie)
  setSystemTime(expiresAt - 1000)
  const hosting = socket(code, host.cookie)
  expect(await hosting.receive()).toBe('{"type":"ready","role":"host"}')
  const joining = socket(code, guest.cookie)
  expect(await joining.receive()).toBe('{"type":"ready","role":"guest"}')
  expect(await hosting.receive()).toBe('{"type":"peer-joined"}')
  joining.ws.close()
  expect(await hosting.receive()).toBe('{"type":"peer-left"}')
  setSystemTime(expiresAt - 1000 + 10 * 60_000)
  expect((await socket(code, guest.cookie).closed).code).toBe(1002)
  expect(await hosting.receive()).toBe('{"type":"guest-expired"}')
  hosting.ws.close()
})

test('rejects a binary message over the relay payload cap', async () => {
  start()
  const host = await server.signIn()
  const { code } = await create(host.cookie)
  const hosting = socket(code, host.cookie)
  expect(await hosting.receive()).toBe('{"type":"ready","role":"host"}')
  hosting.ws.send(new Uint8Array(1024 * 1024 + 1))
  expect((await hosting.closed).code).toBe(1006)
})
