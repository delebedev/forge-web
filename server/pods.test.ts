import { afterEach, beforeEach, expect, test } from 'bun:test'
import { POD_SOCKET, PodStateSchema, type PodCommand, type PodState } from './contract/pod-wire.ts'
import { HOST_GRACE_MS, TableCodeSchema, tableCloseReason } from './contract/table-wire.ts'
import { FriendRelay } from './friends.ts'
import { relayClock } from './test/relay-clock.ts'
import { until } from './test/table-pages.ts'
import { testServer } from './test/test-support.ts'

const ORIGIN = 'http://127.0.0.1:5173'
let relay: FriendRelay
let server: ReturnType<typeof testServer>

beforeEach(() => {
  relay = new FriendRelay(ORIGIN)
  server = testServer({}, { friends: relay })
})

afterEach(() => {
  relay.stop()
  void server.stop()
})

async function browser() {
  const response = await server.request('/api/friends/status', { headers: { Origin: ORIGIN } })
  return response.headers.get('Set-Cookie')!.split(';')[0]!
}

const post = (cookie: string | null, name: string, origin = ORIGIN) =>
  server.post('/api/friends/pods', { name }, { Origin: origin, ...(cookie && { Cookie: cookie }) })

async function create(cookie: string, name = 'Ann') {
  const response = await post(cookie, name)
  expect(response.status).toBe(201)
  expect(response.headers.get('Cache-Control')).toBe('no-store')
  return TableCodeSchema.parse(await response.json()).code
}

function connect(code: string, cookie: string | null, query = 'v=1') {
  const ClientWebSocket = WebSocket as unknown as {
    new (url: string, options: Bun.WebSocketOptions): WebSocket & { ping: () => void }
  }
  const ws = new ClientWebSocket(
    `${server.base.replace('http:', 'ws:')}${POD_SOCKET}${code}?${query}`,
    {
      headers: { Origin: ORIGIN, ...(cookie && { Cookie: cookie }) },
    },
  )
  const states: PodState[] = []
  const texts: string[] = []
  ws.addEventListener('message', ({ data }) => {
    texts.push(data as string)
    states.push(PodStateSchema.parse(JSON.parse(data as string)))
  })
  const closed = new Promise<CloseEvent>((resolve) => ws.addEventListener('close', resolve))
  const opened = new Promise((resolve) => ws.addEventListener('open', resolve))
  const page = {
    ws,
    texts,
    closed,
    ended: async () => {
      const { code: why } = await closed
      return tableCloseReason(why) ?? why
    },
    async sync() {
      const lost = closed.then(({ code: why }) => {
        throw new Error(`The connection closed with ${why}`)
      })
      await Promise.race([opened, lost])
      const answered = new Promise((resolve) =>
        ws.addEventListener('pong' as 'message', resolve, { once: true }),
      )
      ws.ping()
      await Promise.race([answered, lost])
      return states.at(-1)!
    },
    say: async (...commands: PodCommand[]) => {
      await opened
      for (const command of commands) {
        ws.send(JSON.stringify(command))
      }
      return page.sync()
    },
  }
  return page
}

test('pods require the same origin and cookie as tables', async () => {
  const owner = await browser()
  expect((await post(owner, 'Ann', 'http://elsewhere.example')).status).toBe(403)
  expect((await post(null, 'Ann')).status).toBe(401)
  expect((await post(owner, ' ')).status).toBe(400)
  const code = await create(owner)
  const again = await post(owner, 'Different')
  expect(again.status).toBe(409)
  expect(await again.json()).toEqual({ code })
  expect(await connect(code, null).ended()).toBe(1002)
  expect(await connect(code, owner, 'v=2').ended()).toBe('protocol')
  expect(await connect('unknown', owner).ended()).toBe('gone')
  const host = connect(code, owner)
  expect(await host.sync()).toMatchObject({
    you: 0,
    host: 0,
    people: [{ seat: 0, name: 'Ann', connected: true }],
    view: null,
    recovery: null,
  })
  host.ws.send('unreadable')
  expect(await host.ended()).toBe('protocol')
})

test('a pod seats up to eight cookies and keeps owner identity when people switch seats or reconnect', async () => {
  const [owner, visitor, ...others] = await Promise.all(Array.from({ length: 9 }, browser))
  const code = await create(owner!, 'Player 2')
  const host = connect(code, owner!)
  const guest = connect(code, visitor!)
  expect(await guest.sync()).toMatchObject({
    you: 1,
    people: [
      { seat: 0, name: 'Player 2' },
      { seat: 1, name: 'Player 2 2' },
    ],
  })
  expect((await guest.say({ type: 'swap', from: 0, to: 7 })).host).toBe(0)
  expect(
    await host.say({ type: 'swap', from: 0, to: 7 }, { type: 'swap', from: 7, to: 1 }),
  ).toMatchObject({ host: 1, you: 1, people: [{ seat: 1 }, { seat: 7 }] })

  const replacement = connect(code, visitor!, 'v=1&as=7')
  expect(await replacement.sync()).toMatchObject({ host: 1, you: 7 })
  expect(await guest.ended()).toBe('elsewhere')
  const newHost = connect(code, owner!)
  expect(await newHost.sync()).toMatchObject({ host: 1, you: 1 })
  expect(await host.ended()).toBe('elsewhere')
  expect((await replacement.say({ type: 'name', name: 'PLAYER 2' })).people[1]?.name).toBe(
    'PLAYER 2 2',
  )

  for (const [i, cookie] of others.slice(0, 6).entries()) {
    expect((await connect(code, cookie).sync()).you).toBe([0, 2, 3, 4, 5, 6][i]!)
  }
  expect((await newHost.sync()).people.map(({ seat }) => seat)).toEqual([0, 1, 2, 3, 4, 5, 6, 7])
  expect(await connect(code, others[6]!).ended()).toBe('full')

  await newHost.say({ type: 'remove', seat: 7 })
  expect(await replacement.ended()).toBe('removed')
  const last = connect(code, others[6]!)
  expect((await last.sync()).you).toBe(7)
  last.ws.send(JSON.stringify({ type: 'leave' }))
  expect(await last.ended()).toBe('left')
  await newHost.say({ type: 'remove', seat: 1 })
  expect((await newHost.sync()).host).toBe(1)
  newHost.ws.send(JSON.stringify({ type: 'close' }))
  expect(await newHost.ended()).toBe('left')
  expect(await connect(code, owner!).ended()).toBe('gone')
})

test('a disconnected host can rejoin before the pod closes and a lost host expires it', async () => {
  const clock = relayClock()
  try {
    const owner = await browser()
    const code = await create(owner)
    const host = connect(code, owner)
    const guest = connect(code, await browser())
    await guest.sync()
    const revision = (await host.sync()).revision
    host.ws.close()
    await host.closed
    await until(async () => !(await guest.sync()).people[0]?.connected)
    expect((await guest.sync()).revision).toBeGreaterThan(revision)
    clock.advance(HOST_GRACE_MS / 2)
    await guest.sync()
    const back = connect(code, owner)
    expect(await back.sync()).toMatchObject({
      host: 0,
      you: 0,
      people: [{ connected: true }, { connected: true }],
    })
    clock.advance(HOST_GRACE_MS / 2)
    back.ws.close()
    await back.closed
    await until(async () => !(await guest.sync()).people[0]?.connected)
    clock.advance(HOST_GRACE_MS / 2)
    await guest.sync()
    clock.advance(HOST_GRACE_MS / 2)
    expect(await guest.ended()).toBe('hostLeft')
    expect(await connect(code, owner).ended()).toBe('gone')
  } finally {
    clock.restore()
  }
})
