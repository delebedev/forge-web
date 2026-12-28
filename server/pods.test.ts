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

const offer = (seat: number, turn = 0) => ({
  seat,
  round: 0,
  pick: turn,
  turn,
  packId: seat + turn * 8,
  pack: [`Private card ${seat}.${turn}`],
  pool: [],
  sidePicks: [],
  complete: false,
})

function firstCommit(state: PodState): Extract<PodCommand, { type: 'commit' }> {
  const humans = state.people.map(({ seat }) => seat)
  return {
    type: 'commit',
    revision: state.revision,
    checkpoint: {
      seed: 100,
      catalogVersion: 'draft-catalog',
      releaseId: 'draft-release',
      packSets: ['TST', 'TST', 'TST'],
      humans,
      picks: [],
    },
    views: humans.map((seat) => offer(seat)),
  }
}

test('only the host can freeze an online roster and each browser receives only its own offer', async () => {
  const [owner, visitor] = await Promise.all([browser(), browser()])
  const code = await create(owner)
  const host = connect(code, owner)
  const guest = connect(code, visitor)
  await guest.sync()
  await host.say({ type: 'swap', from: 0, to: 6 })
  const start = firstCommit(await host.sync())
  expect((await guest.say(start)).view).toBeNull()
  expect(
    (await host.say({ ...start, checkpoint: { ...start.checkpoint, humans: [1, 7] } })).view,
  ).toBeNull()
  expect((await host.say({ ...start, views: [offer(6), offer(6)] })).view).toBeNull()
  expect(
    (
      await host.say({
        ...start,
        checkpoint: {
          ...start.checkpoint,
          picks: [
            { seat: 1, turn: 0, packId: 1, slot: 0, card: 'Private card 1.0', sideboard: false },
          ],
        },
      })
    ).view,
  ).toBeNull()
  guest.ws.close()
  await guest.closed
  await until(async () => !(await host.sync()).people[0]?.connected)
  const away = await host.say(start)
  expect(away.revision).toBeGreaterThan(start.revision)
  expect(away.view).toBeNull()
  expect((await host.say(firstCommit(away))).view).toBeNull()
  const back = connect(code, visitor)
  expect((await back.sync()).you).toBe(1)
  expect((await host.say(start)).view).toBeNull()
  const ready = firstCommit(await host.sync())
  const opened = await host.say(ready)
  expect(opened.revision).toBe(ready.revision + 1)
  expect(opened.view).toEqual(offer(6))
  expect(opened.recovery).toEqual({ checkpoint: ready.checkpoint, pending: [] })
  expect(host.texts.join()).not.toContain('Private card 1.0')
  expect(await back.sync()).toMatchObject({
    packSets: ready.checkpoint.packSets,
    recovery: null,
    view: offer(1),
  })
  expect(back.texts.join()).not.toContain('Private card 6.0')
  expect(back.texts.join()).not.toContain('draft-catalog')
  expect(await connect(code, await browser()).ended()).toBe('started')
  expect(
    (await host.say({ type: 'swap', from: 6, to: 2 }, { type: 'remove', seat: 1 })).people.map(
      ({ seat }) => seat,
    ),
  ).toEqual([1, 6])
  expect((await back.say({ type: 'leave' })).view).toEqual(offer(1))
})

test('committing a pending prefix preserves a pick received in flight through a host reload', async () => {
  const [owner, visitor] = await Promise.all([browser(), browser()])
  const code = await create(owner)
  const host = connect(code, owner)
  const guest = connect(code, visitor)
  await guest.sync()
  const start = firstCommit(await host.sync())
  const opened = await host.say(start)
  const hostPick = { turn: 0, packId: 0, slot: 0, card: 'Private card 0.0', sideboard: true }
  const guestPick = { turn: 0, packId: 1, slot: 0, card: 'Private card 1.0', sideboard: false }
  const queued = await host.say({ type: 'pick', pick: hostPick })
  expect(queued.submitted).toBe(true)
  expect(queued.revision).toBe(opened.revision)
  expect(queued.recovery?.pending).toEqual([{ seat: 0, ...hostPick }])
  for (const field of [{ turn: 1 }, { packId: 0 }, { slot: 1 }, { card: 'Private card 0.0' }]) {
    expect((await guest.say({ type: 'pick', pick: { ...guestPick, ...field } })).submitted).toBe(
      false,
    )
  }
  const picking = await guest.say(
    { type: 'pick', pick: guestPick },
    { type: 'pick', pick: guestPick },
  )
  expect(picking.submitted).toBe(true)
  expect(picking.recovery).toBeNull()
  expect((await host.sync()).recovery?.pending).toEqual([
    { seat: 0, ...hostPick },
    { seat: 1, ...guestPick },
  ])

  const waiting = {
    ...offer(0),
    pack: [],
    packId: null,
    pool: [hostPick.card],
    sidePicks: [hostPick.card],
  }
  const commit = {
    ...start,
    revision: queued.revision,
    checkpoint: { ...start.checkpoint, picks: queued.recovery!.pending },
    views: [waiting, offer(1)],
  }
  for (const rejected of [
    { ...commit, revision: start.revision },
    { ...commit, checkpoint: { ...commit.checkpoint, seed: commit.checkpoint.seed + 1 } },
    { ...commit, checkpoint: { ...commit.checkpoint, picks: [{ seat: 1, ...guestPick }] } },
    { ...commit, checkpoint: { ...commit.checkpoint, picks: [] } },
  ]) {
    expect((await host.say(rejected)).revision).toBe(queued.revision)
  }
  const partial = await host.say(commit)
  expect(partial.revision).toBe(queued.revision + 1)
  expect(partial.view).toEqual(waiting)
  expect(partial.submitted).toBe(false)
  expect(partial.people[0]?.waiting).toBe(true)
  expect(partial.recovery).toEqual({
    checkpoint: commit.checkpoint,
    pending: [{ seat: 1, ...guestPick }],
  })
  expect((await guest.sync()).submitted).toBe(true)

  const back = connect(code, owner)
  expect(await host.ended()).toBe('elsewhere')
  expect((await back.sync()).recovery).toEqual(partial.recovery)
  const next = {
    ...commit,
    revision: partial.revision,
    checkpoint: {
      ...commit.checkpoint,
      picks: [...commit.checkpoint.picks, { seat: 1, ...guestPick }],
    },
    views: [
      { ...offer(0, 1), pool: waiting.pool, sidePicks: waiting.sidePicks },
      { ...offer(1, 1), pool: [guestPick.card] },
    ],
  }
  expect(
    (
      await back.say({
        ...next,
        checkpoint: {
          ...next.checkpoint,
          picks: [{ ...next.checkpoint.picks[0]!, sideboard: false }, next.checkpoint.picks[1]!],
        },
      })
    ).revision,
  ).toBe(partial.revision)
  expect((await back.say(next)).recovery).toEqual({ checkpoint: next.checkpoint, pending: [] })
  expect((await guest.say({ type: 'pick', pick: guestPick })).submitted).toBe(false)
  expect(await guest.sync()).toMatchObject({ view: next.views[1], recovery: null })
  expect(guest.texts.join()).not.toContain(hostPick.card)
})
