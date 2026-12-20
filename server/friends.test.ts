import { afterEach, expect, setSystemTime, spyOn, test } from 'bun:test'
import type { ServerWebSocket } from 'bun'
import { createHash } from 'node:crypto'
import {
  FRIEND_CONTROL_PACKET,
  FRIEND_FRAME_HEADER,
  FRIEND_FRAME_PACKET,
  FRIEND_HOST_CLOSE,
  FriendRoomSchema,
  hostCloseReason,
  readHostClose,
} from './contract/wire-schemas.ts'
import { FriendRelay, type FriendSocketData } from './friends.ts'
import { Logger, type LogFields } from './platform/log.ts'
import { testServer } from './test/test-support.ts'

const ORIGIN = 'http://127.0.0.1:5173'
const ROOM_PATH = '/api/friends/rooms'
const STATUS_PATH = '/api/friends/status'
let server: ReturnType<typeof testServer>
let relay: FriendRelay

afterEach(() => {
  setSystemTime()
  void server.stop()
})

function start(origin = ORIGIN) {
  relay = new FriendRelay(origin)
  server = testServer({}, { friends: relay })
}

const TABLE_LINES = new Set(['Table created', 'Guest joined', 'Table ended', 'Table refused'])

/** Records the relay's lifecycle lines; request logging shares the INFO method. */
function relayLog() {
  const info = spyOn(Logger.prototype, 'info').mockImplementation(() => {})
  return {
    lines: () =>
      info.mock.calls.flatMap(([message, fields]) =>
        TABLE_LINES.has(message) ? [{ message, ...fields } as { message: string } & LogFields] : [],
      ),
    [Symbol.dispose]: () => info.mockRestore(),
  }
}

/** Polls until the relay has logged `count` lines; socket close handlers run after the client sees the close. */
async function lines(log: ReturnType<typeof relayLog>, count: number) {
  for (let attempt = 0; attempt < 100 && log.lines().length < count; attempt++) {
    await Bun.sleep(5)
  }
  return log.lines()
}

function expectAnonymous(log: ReturnType<typeof relayLog>, secrets: string[]) {
  const text = JSON.stringify(log.lines())
  for (const secret of [...secrets, '127.0.0.1', 'friend_session', '/api/friends']) {
    expect(text).not.toContain(secret)
  }
}

/** How the log names a browser: a hash of its relay cookie, never the cookie. */
const logId = (cookie: string) =>
  createHash('sha256').update(cookie.split('=')[1]!).digest('hex').slice(0, 12)

/** A host packet: a JSON control, or a game frame of `round`. */
const control = (kind: string, fields = '') =>
  new TextEncoder().encode(
    String.fromCharCode(FRIEND_CONTROL_PACKET) + `{"kind":"${kind}"${fields}}`,
  )
const frame = (round: number) => {
  const bytes = new Uint8Array(FRIEND_FRAME_HEADER + 4)
  bytes[0] = FRIEND_FRAME_PACKET
  new DataView(bytes.buffer).setUint32(1, round)
  return bytes
}

async function browserCookie() {
  const response = await server.request(STATUS_PATH, { headers: { Origin: ORIGIN } })
  expect(response.status).toBe(200)
  const session = response.headers.get('Set-Cookie')
  expect(session).toMatch(
    /^friend_session=[0-9a-f]{64}; Path=\/api\/friends; HttpOnly; SameSite=Lax$/,
  )
  return session!.split(';')[0]!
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

test('discovery is origin-specific and never starts a browser session', async () => {
  start()
  for (const [origin, enabled] of [
    [ORIGIN, true],
    ['http://elsewhere.example', false],
  ] as const) {
    const response = await server.request('/api/friends/availability', {
      headers: { Origin: origin },
    })
    expect(await response.json()).toEqual({ enabled })
    expect(response.headers.get('Set-Cookie')).toBeNull()
    expect(response.headers.get('Cache-Control')).toBe('no-store')
  }
})

test('the relay is disabled by default', async () => {
  server = testServer()
  const discovery = await server.request('/api/friends/availability')
  expect(await discovery.json()).toEqual({ enabled: false })
  expect(discovery.headers.get('Set-Cookie')).toBeNull()
  const status = await server.request(STATUS_PATH, { headers: { Origin: ORIGIN } })
  expect(status.status).toBe(404)
  expect(status.headers.has('Set-Cookie')).toBe(false)
  expect((await invite()).status).toBe(404)
  expect((await socket('unknown').closed).code).toBe(1002)
})

test('status issues a stable browser cookie and only the preview origin can use it', async () => {
  start()
  const host = new URL(ORIGIN).host
  const status = await server.request(STATUS_PATH, { headers: { Host: host } })
  expect(status.status).toBe(200)
  expect(status.headers.get('Cache-Control')).toBe('no-store')
  expect(await status.json()).toEqual({ enabled: true })
  const cookie = status.headers.get('Set-Cookie')!.split(';')[0]!
  const repeat = await server.request(STATUS_PATH, { headers: { Host: host, Cookie: cookie } })
  expect(repeat.status).toBe(200)
  expect(repeat.headers.has('Set-Cookie')).toBe(false)
  for (const headers of [undefined, { Host: host, Origin: 'http://elsewhere.example' }]) {
    const denied = await server.request(STATUS_PATH, { headers })
    expect(denied.status).toBe(404)
    expect(denied.headers.has('Set-Cookie')).toBe(false)
  }
  const account = await server.signIn()
  expect((await invite()).status).toBe(401)
  expect((await invite('friend_session=invalid')).status).toBe(401)
  expect((await invite(account.cookie)).status).toBe(401)
  expect((await invite(cookie, 'http://elsewhere.example')).status).toBe(403)
  const room = await create(cookie)
  expect((await socket(room.code).closed).code).toBe(1002)
  expect((await socket(room.code, account.cookie).closed).code).toBe(1002)
  expect((await socket(room.code, cookie, 'http://elsewhere.example').closed).code).toBe(1002)
  const hostSocket = socket(room.code, cookie)
  expect(await hostSocket.receive()).toBe('{"type":"ready","role":"host"}')
  expect((await invite(cookie)).status).toBe(409)
  hostSocket.ws.close()
})

test('the browser cookie is Secure when the preview origin uses HTTPS', async () => {
  const origin = 'https://preview.example'
  start(origin)
  const status = await server.request(STATUS_PATH, { headers: { Origin: origin } })
  expect(status.status).toBe(200)
  expect(status.headers.get('Set-Cookie')).toMatch(
    /^friend_session=[0-9a-f]{64}; Path=\/api\/friends; HttpOnly; SameSite=Lax; Secure$/,
  )
})

test('caps room creation by browser as well as address', async () => {
  start()
  const host = await browserCookie()
  for (let room = 0; room < 5; room++) {
    await create(host)
  }
  expect((await invite(host)).status).toBe(429)
  for (let room = 5; room < 30; room++) {
    await create(await browserCookie())
  }
  expect((await invite(await browserCookie())).status).toBe(429)
})

test('pairs two signed-out browsers, relays binary both ways, and reattaches the original guest', async () => {
  start()
  const host = await browserCookie()
  const guest = await browserCookie()
  const other = await browserCookie()
  expect(new Set([host, guest, other]).size).toBe(3)
  const { code } = await create(host)
  expect((await socket(code, guest).closed).code).toBe(1002)

  const hosting = socket(code, host)
  expect(await hosting.receive()).toBe('{"type":"ready","role":"host"}')
  expect((await socket(code, host).closed).code).toBe(1002)
  const joining = socket(code, guest)
  expect(await joining.receive()).toBe('{"type":"ready","role":"guest"}')
  expect(await joining.receive()).toBe('{"type":"peer-joined"}')
  expect(await hosting.receive()).toBe('{"type":"peer-joined"}')
  expect((await socket(code, guest).closed).code).toBe(1002)
  expect((await socket(code, other).closed).code).toBe(1002)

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
  expect((await socket(code, other).closed).code).toBe(1002)
  hosting.ws.send(outbound)
  setSystemTime(Date.now() + 31_000)
  const rejoining = socket(code, guest)
  expect(await rejoining.receive()).toBe('{"type":"ready","role":"guest"}')
  expect(await rejoining.receive()).toBe('{"type":"peer-joined"}')
  expect(await hosting.receive()).toBe('{"type":"peer-joined"}')
  hosting.ws.send(inbound)
  expect(await rejoining.receive()).toEqual(inbound.buffer)

  hosting.ws.close()
  const close = await rejoining.closed
  expect(close.code).toBe(4001)
  expect(close.reason).toBe('Host left')
  expect((await socket(code, host).closed).code).toBe(1002)
})

test('rejects a first join at 30 minutes and reconnect at 10 minutes absent', async () => {
  start()
  const startTime = Date.now()
  const host = await browserCookie()
  const guest = await browserCookie()

  const first = await create(host)
  expect(first.expiresAt).toBeGreaterThanOrEqual(startTime + 30 * 60_000)
  const waiting = socket(first.code, host)
  expect(await waiting.receive()).toBe('{"type":"ready","role":"host"}')
  setSystemTime(first.expiresAt)
  expect((await socket(first.code, guest).closed).code).toBe(1002)
  expect((await waiting.closed).code).toBe(4002)

  const { code, expiresAt } = await create(host)
  setSystemTime(expiresAt - 1000)
  const hosting = socket(code, host)
  expect(await hosting.receive()).toBe('{"type":"ready","role":"host"}')
  const joining = socket(code, guest)
  expect(await joining.receive()).toBe('{"type":"ready","role":"guest"}')
  expect(await hosting.receive()).toBe('{"type":"peer-joined"}')
  joining.ws.close()
  expect(await hosting.receive()).toBe('{"type":"peer-left"}')
  setSystemTime(expiresAt - 1000 + 10 * 60_000)
  expect((await socket(code, guest).closed).code).toBe(1002)
  expect(await hosting.receive()).toBe('{"type":"guest-expired"}')
  hosting.ws.close()
})

test('rejects a binary message over the relay payload cap', async () => {
  start()
  const host = await browserCookie()
  const { code } = await create(host)
  const hosting = socket(code, host)
  expect(await hosting.receive()).toBe('{"type":"ready","role":"host"}')
  hosting.ws.send(new Uint8Array(1024 * 1024 + 1))
  expect((await hosting.closed).code).toBe(1006)
})

test('logs an anonymous lifecycle for create, join, rejoin and host departure', async () => {
  start()
  using log = relayLog()
  const host = await browserCookie()
  const guest = await browserCookie()
  const { code } = await create(host)
  const hosting = socket(code, host)
  expect(await hosting.receive()).toBe('{"type":"ready","role":"host"}')
  const joining = socket(code, guest)
  expect(await joining.receive()).toBe('{"type":"ready","role":"guest"}')
  expect(await joining.receive()).toBe('{"type":"peer-joined"}')
  expect(await hosting.receive()).toBe('{"type":"peer-joined"}')
  hosting.ws.send(Uint8Array.of(1, 2, 3))
  expect(await joining.receive()).toEqual(Uint8Array.of(1, 2, 3).buffer)
  joining.ws.close()
  expect(await hosting.receive()).toBe('{"type":"peer-left"}')
  setSystemTime(Date.now() + 61_000)
  const rejoining = socket(code, guest)
  expect(await rejoining.receive()).toBe('{"type":"ready","role":"guest"}')
  expect(await rejoining.receive()).toBe('{"type":"peer-joined"}')
  expect(await hosting.receive()).toBe('{"type":"peer-joined"}')
  rejoining.ws.send(Uint8Array.of(4, 5))
  expect(await hosting.receive()).toEqual(Uint8Array.of(4, 5).buffer)
  hosting.ws.close()
  expect((await rejoining.closed).code).toBe(4001)

  const table = (await lines(log, 4))[0]?.['table']
  expect(table).toMatch(/^[0-9a-f]{8}$/)
  expect(log.lines()).toEqual([
    { message: 'Table created', table, host: logId(host), open: 1, withGuest: 0 },
    {
      message: 'Guest joined',
      table,
      host: logId(host),
      guest: logId(guest),
      rejoin: false,
      afterS: 0,
      open: 1,
      withGuest: 1,
    },
    {
      message: 'Guest joined',
      table,
      host: logId(host),
      guest: logId(guest),
      rejoin: true,
      afterS: 61,
      open: 1,
      withGuest: 1,
    },
    {
      message: 'Table ended',
      table,
      reason: 'host-left',
      host: logId(host),
      guest: logId(guest),
      stage: 'lobby',
      games: 0,
      stageFrom: 'relay',
      durationS: 61,
      guestJoined: true,
      rejoins: 1,
      messages: 2,
      bytes: 5,
      open: 0,
      withGuest: 0,
    },
  ])
  expectAnonymous(log, [code, host.split('=')[1]!, guest.split('=')[1]!])
})

test('a host close reason tells a finished table from an abandoned one, and nothing else', async () => {
  const finished = { stage: 'finished', cause: 'close', games: 2 } as const
  expect(readHostClose(FRIEND_HOST_CLOSE, hostCloseReason(finished))).toEqual(finished)
  expect(readHostClose(4000, 'lobby left 0')).toEqual({ stage: 'lobby', cause: 'left', games: 0 })
  for (const [code, reason] of [
    [1000, ''],
    [1001, 'playing close 1'],
    [4000, 'playing left'],
    [4000, 'playing secret 1'],
    [4000, 'playing left 1 extra'],
    [4000, 'playing left 1000'],
    [4000, 'playing left -1'],
  ] as const) {
    expect(readHostClose(code, reason)).toBeUndefined()
  }

  // Bun's client sends no close reason, so the relay's handler receives one directly.
  relay = new FriendRelay(ORIGIN)
  const sockets: ServerWebSocket<FriendSocketData>[] = []
  const open = relay.websocket.open!
  relay.websocket.open = (socket) => {
    sockets.push(socket)
    return open(socket)
  }
  server = testServer({}, { friends: relay })
  using log = relayLog()
  const ended = async (code: number, reason: string) => {
    const cookie = await browserCookie()
    const hosting = socket((await create(cookie)).code, cookie)
    await hosting.receive()
    const before = log.lines().length
    void relay.websocket.close!(sockets.at(-1)!, code, reason)
    return (await lines(log, before + 1)).at(-1)!
  }
  expect(await ended(4000, 'playing close 2')).toMatchObject({
    message: 'Table ended',
    reason: 'host-left',
    stage: 'playing',
    cause: 'close',
    games: 2,
    stageFrom: 'host',
  })
  const silent = await ended(1000, '')
  expect(silent).toMatchObject({
    message: 'Table ended',
    reason: 'host-left',
    stage: 'lobby',
    games: 0,
    stageFrom: 'relay',
  })
  expect(silent).not.toHaveProperty('cause')
})

test('logs why a table ended and which creations were refused', async () => {
  start()
  using log = relayLog()
  const host = await browserCookie()
  const guest = await browserCookie()

  const unused = await create(host)
  setSystemTime(unused.expiresAt)
  const replaced = await create(host)
  const replacement = await create(host)
  const hosting = socket(replacement.code, host)
  expect(await hosting.receive()).toBe('{"type":"ready","role":"host"}')
  expect((await invite(host)).status).toBe(409)
  const joining = socket(replacement.code, guest)
  expect(await joining.receive()).toBe('{"type":"ready","role":"guest"}')
  expect(await hosting.receive()).toBe('{"type":"peer-joined"}')
  joining.ws.close()
  expect(await hosting.receive()).toBe('{"type":"peer-left"}')
  setSystemTime(unused.expiresAt + 20 * 60_000)
  expect((await invite(host)).status).toBe(201)
  expect((await hosting.closed).code).toBe(4002)
  expect((await invite(host)).status).toBe(429)
  const ended = (await lines(log, 10)).filter(({ message }) => message !== 'Table created')
  expect(ended.map(({ message, reason, status }) => [message, reason, status])).toEqual([
    ['Table ended', 'invite-expired', undefined],
    ['Table ended', 'replaced', undefined],
    ['Table refused', 'host-busy', 409],
    ['Guest joined', undefined, undefined],
    ['Table ended', 'guest-gone', undefined],
    ['Table refused', 'rate-limit', 429],
  ])
  expect(ended[0]).toMatchObject({ durationS: 1800, guestJoined: false, messages: 0, bytes: 0 })
  expect(ended[4]).toMatchObject({ durationS: 1200, guestJoined: true, rejoins: 0 })
  expectAnonymous(log, [unused.code, replaced.code, replacement.code, host.split('=')[1]!])
})

test('refuses new tables at capacity and ends open tables at shutdown', async () => {
  start()
  using log = relayLog()
  const startTime = Date.now()
  // The rate limiter reads the monotonic clock, so move it with the wall clock.
  const monotonic = performance.now()
  const clock = spyOn(performance, 'now').mockImplementation(
    () => monotonic + Date.now() - startTime,
  )
  for (let room = 0; room < 64; room++) {
    setSystemTime(startTime + Math.floor(room / 25) * 61_000)
    await create(await browserCookie())
  }
  clock.mockRestore()
  expect((await invite(await browserCookie())).status).toBe(503)
  expect(log.lines().at(-1)).toEqual({
    message: 'Table refused',
    status: 503,
    reason: 'capacity',
    open: 64,
    withGuest: 0,
  })

  const host = await browserCookie()
  setSystemTime(startTime + 31 * 60_000)
  const { code } = await create(host)
  const hosting = socket(code, host)
  expect(await hosting.receive()).toBe('{"type":"ready","role":"host"}')
  relay.stop()
  expect((await hosting.closed).code).toBe(4003)
  expect(log.lines().at(-1)).toMatchObject({
    message: 'Table ended',
    reason: 'shutdown',
    guestJoined: false,
    open: 0,
  })
})

test('logs an idle end when a joined pair stops relaying', async () => {
  start()
  using log = relayLog()
  const host = await browserCookie()
  const guest = await browserCookie()
  const { code } = await create(host)
  const hosting = socket(code, host)
  expect(await hosting.receive()).toBe('{"type":"ready","role":"host"}')
  const joining = socket(code, guest)
  expect(await joining.receive()).toBe('{"type":"ready","role":"guest"}')
  expect(await hosting.receive()).toBe('{"type":"peer-joined"}')
  setSystemTime(Date.now() + 10 * 60_000)
  expect((await invite(await browserCookie())).status).toBe(201)
  expect((await hosting.closed).code).toBe(4002)
  expect((await lines(log, 4)).find(({ message }) => message === 'Table ended')).toMatchObject({
    reason: 'idle',
    durationS: 600,
    guestJoined: true,
    rejoins: 0,
    open: 0,
  })
})

test('every ended table says where it was and how many games started, whoever ended it', async () => {
  start()
  using log = relayLog()
  const ended = () => log.lines().filter(({ message }) => message === 'Table ended')
  const pair = async () => {
    const host = await browserCookie()
    const guest = await browserCookie()
    const { code } = await create(host)
    const hosting = socket(code, host)
    await hosting.receive()
    const joining = socket(code, guest)
    await joining.receive()
    await joining.receive()
    await hosting.receive()
    return { hosting, joining }
  }

  // An unjoined invite and a replaced one never reached a game.
  const host = await browserCookie()
  const unused = await create(host)
  setSystemTime(unused.expiresAt)
  await create(host)
  await create(host)
  expect(ended().map(({ reason, stage, games }) => [reason, stage, games])).toEqual([
    ['invite-expired', 'lobby', 0],
    ['replaced', 'lobby', 0],
  ])

  // Loading, then the first game; the friend never keeps, and the host leaves without a reason.
  const opening = await pair()
  opening.hosting.ws.send(control('loading'))
  await opening.joining.receive()
  opening.hosting.ws.send(frame(1))
  await opening.joining.receive()
  const logged = log.lines().length
  opening.hosting.ws.close()
  await opening.joining.closed
  expect((await lines(log, logged + 1)).at(-1)).toMatchObject({
    reason: 'host-left',
    stage: 'playing',
    games: 1,
    stageFrom: 'relay',
  })

  // Two games, then a vote for another, then a quiet table.
  const voted = await pair()
  for (const packet of [frame(1), frame(2), control('vote', ',"choice":"rematch","round":2')]) {
    voted.joining.ws.send(packet)
    await voted.hosting.receive()
  }
  setSystemTime(Date.now() + 10 * 60_000)
  await create(await browserCookie())
  await voted.hosting.closed
  expect(ended().at(-1)).toMatchObject({ reason: 'idle', stage: 'finished', games: 2 })

  // Each reading is the last the relay sees before the table ends.
  const endAfter = async (packets: Uint8Array[]) => {
    const table = await pair()
    for (const packet of packets) {
      table.hosting.ws.send(packet)
      await table.joining.receive()
    }
    const logged = log.lines().length
    table.hosting.ws.close()
    await table.joining.closed
    return (await lines(log, logged + 1)).at(-1)
  }
  expect(await endAfter([control('loading')])).toMatchObject({ stage: 'loading', games: 0 })
  expect(
    await endAfter([control('start', ',"round":1,"format":"commander","matchId":"m"')]),
  ).toMatchObject({ stage: 'playing', games: 0 })
  // A guest rejoining a finished table is told so, then sent the finished game's frames again.
  const finished = ',"round":1,"format":"commander","hostVote":null,"hostResult":"win"'
  expect(await endAfter([frame(1), control('finished', finished), frame(1)])).toMatchObject({
    stage: 'finished',
    games: 1,
    stageFrom: 'relay',
  })

  // Back to the lobby after a game, then a server restart.
  const reset = await pair()
  for (const packet of [frame(3), control('reset')]) {
    reset.hosting.ws.send(packet)
    await reset.joining.receive()
  }
  relay.stop()
  await reset.hosting.closed
  expect(ended().at(-1)).toMatchObject({ reason: 'shutdown', stage: 'lobby', games: 3 })
  expect(ended().every(({ stage, games }) => stage !== undefined && games !== undefined)).toBe(true)
})

test('signed-in players are named by account, so a returning host counts once', async () => {
  start()
  using log = relayLog()
  const hostAccount = await server.signIn()
  const guestAccount = await server.signIn()
  const host = await browserCookie()
  const guest = await browserCookie()
  const { code } = await create(`${host}; ${hostAccount.cookie}`)
  const hosting = socket(code, `${host}; ${hostAccount.cookie}`)
  await hosting.receive()
  const joining = socket(code, `${guest}; ${guestAccount.cookie}`)
  await joining.receive()
  await hosting.receive()
  hosting.ws.close()
  await joining.closed
  const players = {
    host: logId(host),
    hostAccount: hostAccount.playerId,
    guest: logId(guest),
    guestAccount: guestAccount.playerId,
  }
  const [created, joined, ended] = await lines(log, 3)
  expect(created).toMatchObject({ host: players.host, hostAccount: players.hostAccount })
  expect(created).not.toHaveProperty('guest')
  expect(joined).toMatchObject(players)
  expect(ended).toMatchObject(players)
  expectAnonymous(log, [code, host.split('=')[1]!, guest.split('=')[1]!])
})
