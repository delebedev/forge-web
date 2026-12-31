import { afterEach, beforeEach, expect, spyOn, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  POD_SOCKET,
  PodStateSchema,
  type PodCommand,
  type PodState,
} from '../../contract/pod-wire.ts'
import {
  HOST_GRACE_MS,
  LOBBY_GRACE_MS,
  startProblem,
  TableCodeSchema,
  tableCloseReason,
} from '../../contract/table-wire.ts'
import { Multiplayer } from '../index.ts'
import { Logger } from '../../platform/log.ts'
import { relayClock } from '../test/relay-clock.ts'
import {
  connect as connectTable,
  deck,
  drop as dropTable,
  newPage,
  pass,
  until,
} from '../test/table-pages.ts'
import { testServer } from '../../test/test-support.ts'

const ORIGIN = 'http://127.0.0.1:5173'
let relay: Multiplayer
let server: ReturnType<typeof testServer>

function start(tablesFile?: string) {
  relay = new Multiplayer(ORIGIN, tablesFile)
  server = testServer({}, { multiplayer: relay })
}

beforeEach(() => start())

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

function connect(code: string, cookie: string | null, query = 'v=1', pageId = newPage()) {
  const ClientWebSocket = WebSocket as unknown as {
    new (url: string, options: Bun.WebSocketOptions): WebSocket & { ping: () => void }
  }
  const ws = new ClientWebSocket(
    `${server.base.replace('http:', 'ws:')}${POD_SOCKET}${code}?${query}&page=${pageId}`,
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
    pageId,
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
  expect(await connect(code, owner, 'v=1', 'bad-page').ended()).toBe('protocol')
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
    await pass(clock, LOBBY_GRACE_MS / 2, guest)
    const back = connect(code, owner)
    expect(await back.sync()).toMatchObject({
      host: 0,
      you: 0,
      people: [{ connected: true }, { connected: true }],
    })
    await pass(clock, LOBBY_GRACE_MS / 2, back, guest)
    back.ws.close()
    await back.closed
    await until(async () => !(await guest.sync()).people[0]?.connected)
    await pass(clock, LOBBY_GRACE_MS - 1, guest)
    clock.advance(1)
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

test('only a returning host can end an incompatible draft for the whole pod', async () => {
  const [owner, visitor] = await Promise.all([browser(), browser()])
  const code = await create(owner)
  const host = connect(code, owner)
  const guest = connect(code, visitor)
  await guest.sync()
  await host.say(firstCommit(await host.sync()))
  const close = { type: 'close', incompatible: true } as const
  expect((await guest.say(close)).view).toEqual(offer(1))
  host.ws.send(JSON.stringify(close))
  expect(await host.ended()).toBe('protocol')
  expect(await guest.ended()).toBe('protocol')
  expect(await connect(code, owner).ended()).toBe('gone')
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

async function finishedDraft(count: number) {
  const cookies = await Promise.all(Array.from({ length: count }, browser))
  const code = await create(cookies[0]!)
  const pages = []
  for (const cookie of cookies) {
    const page = connect(code, cookie)
    await page.sync()
    pages.push(page)
  }
  const host = pages[0]!
  const first = firstCommit(await host.sync())
  expect((await host.say({ type: 'deck', deck: deck('Early') })).deck).toBeNull()
  await host.say(first)
  await host.say({
    type: 'pick',
    pick: { turn: 0, packId: 0, slot: 0, card: 'Private card 0.0', sideboard: false },
  })
  const picking = await host.sync()
  await host.say({
    ...first,
    revision: picking.revision,
    checkpoint: { ...first.checkpoint, picks: picking.recovery!.pending },
    views: first.views.map((v) => ({
      ...v,
      pack: [],
      packId: null,
      pool: [v.pack[0]!],
      complete: true,
    })),
  })
  const decks = pages.map((_, seat) => ({
    name: `Draft seat ${seat}`,
    list: `[Deck]\n39 Plains\n1 Private card ${seat}.0`,
  }))
  for (const [seat, page] of pages.entries()) {
    const state = await page.say({ type: 'deck', deck: decks[seat]! })
    expect(state.deck).toEqual(decks[seat]!)
    expect(state.people[seat]?.ready).toBe(true)
  }
  return { code, pages, cookies, decks }
}

test('a submitted deck can spend each pick only once across both sections', async () => {
  const { pages, decks } = await finishedDraft(2)
  const guest = pages[1]!
  for (const list of [
    '[Deck]\n39 Island\n[Sideboard]\n1 Plains',
    '[Deck]\n39 Island\n1 Private card 0.0',
    '[Deck]\n39 Island\n1 Private card 1.0\n[Sideboard]\n1 Private card 1.0',
    '[Deck]\n40 Island\n[Sideboard]\n1 Unknown',
  ]) {
    expect((await guest.say({ type: 'deck', deck: { name: 'Draft', list } })).deck).toEqual(
      decks[1]!,
    )
  }
  const valid = { name: 'Draft', list: '[Deck]\n40 Forest\n[Sideboard]\n1 Private card 1.0' }
  expect((await guest.say({ type: 'deck', deck: valid })).deck).toEqual(valid)
})

test('mutual challenges reserve private, ready draft tables and support two simultaneous games', async () => {
  const { pages, cookies, decks, code } = await finishedDraft(4)
  const [ann, ben, cam, dan] = pages
  expect((await ann!.say({ type: 'challenge', seat: 3 })).duel).toBeNull()
  expect((await ann!.say({ type: 'challenge', seat: 1 })).duel).toBeNull()
  expect((await dan!.sync()).people[0]?.challenging).toBe(1)
  const benPaired = await ben!.say({ type: 'challenge', seat: 0 })
  const first = benPaired.duel!.code
  expect(benPaired.duel?.host).toBe(false)
  expect((await ann!.sync()).duel).toEqual({ code: first, host: true })
  expect((await cam!.say({ type: 'challenge', seat: 0 })).people[2]?.challenging).toBeNull()
  expect(cam!.texts.join()).not.toContain(first)
  expect(cam!.texts.join()).not.toContain(decks[0]!.list)

  await cam!.say({ type: 'challenge', seat: 3 })
  const second = (await dan!.say({ type: 'challenge', seat: 2 })).duel!.code
  expect(second).not.toEqual(first)
  expect((await cam!.sync()).duel).toEqual({ code: second, host: true })
  expect((await ann!.sync()).duel).toEqual({ code: first, host: true })
  expect(ann!.texts.join()).not.toContain(second)

  const table = (invite: string, seat: number, as = 1) =>
    connectTable(invite, cookies[seat]!, { as }, server.base)
  expect(await table(first, 2).ended()).toBe('full')
  expect(await table(first, 1, 2).ended()).toBe('full')
  const playingHost = connectTable(first, cookies[0]!, { page: ann!.pageId }, server.base)
  const playingGuest = table(first, 1)
  expect(await playingGuest.sync()).toMatchObject({ format: 'draft', you: 2 })
  expect(startProblem((await playingHost.sync()).seats)).toBeNull()
  // Ordinary lobby commands cannot replace either agreed list on the way to the deal.
  expect((await playingGuest.say({ type: 'deck', deck: deck('Replaced') })).seats[1]?.ready).toBe(
    true,
  )
  expect(await playingHost.say({ type: 'start' }, { type: 'started', game: 1 })).toMatchObject({
    stage: 'playing',
    game: 1,
  })
  expect(playingHost.events.find(({ type }) => type === 'deal')).toMatchObject({
    players: [{ deck: decks[0] }, { deck: decks[1] }],
  })
  expect(playingGuest.texts.join()).not.toContain(decks[0]!.list)
  expect(playingGuest.texts.join()).not.toContain(decks[1]!.list)
  const duplicate = connect(code, cookies[0]!)
  // A fresh tab must not take the pod link from the page hosting a game.
  expect(await duplicate.ended()).toBe('hosting')
  expect((await ann!.say({ type: 'return', code: first })).duel?.code).toBe(first)
  await playingHost.say({ type: 'finished', game: 1, winner: 2 })

  const back = await ann!.say({ type: 'return', code: first })
  expect(back.duel).toBeNull()
  expect(back.deck).toEqual(decks[0]!)
  expect((await ben!.sync()).duel?.code).toBe(first)
  expect((await ben!.say({ type: 'return', code: second })).duel?.code).toBe(first)
  expect((await cam!.say({ type: 'return', code: second })).duel).toBeNull()
  expect((await dan!.sync()).duel).toBeNull()
  expect(await table(second, 2).ended()).toBe('gone')

  await cam!.say({ type: 'challenge', seat: 0 })
  const againstCam = await ann!.say({ type: 'challenge', seat: 2 })
  expect(againstCam.duel?.host).toBe(true)
  expect(againstCam.duel?.code).not.toEqual(first)
  await ben!.say({ type: 'return', code: first })
  expect(await playingGuest.ended()).toBe('gone')
  expect((await ann!.sync()).duel).toEqual(againstCam.duel)
  const backInPod = connect(code, cookies[0]!)
  expect((await backInPod.sync()).duel).toEqual(againstCam.duel)
})

test.each([
  ['starting', 'pod'],
  ['starting', 'table'],
  ['playing', 'pod'],
  ['playing', 'table'],
  ['playing', 'both'],
] as const)(
  'a %s duel keeps its host page on %s socket loss unless both links are gone',
  async (stage, lost) => {
    const { pages, cookies, code } = await finishedDraft(2)
    const [host, guest] = pages
    await host!.say({ type: 'challenge', seat: 1 })
    const duel = (await guest!.say({ type: 'challenge', seat: 0 })).duel!.code
    let tableHost = connectTable(duel, cookies[0]!, { page: host!.pageId }, server.base)
    const tableGuest = connectTable(duel, cookies[1]!, { page: guest!.pageId }, server.base)
    await tableGuest.sync()
    await tableHost.say({ type: 'start' })
    if (stage === 'playing') {
      await tableHost.say({ type: 'started', game: 1 })
    }
    expect(await tableHost.sync()).toMatchObject({ stage, game: 1 })

    const refuseDuplicate = async () => {
      const duplicate = connect(code, cookies[0]!)
      expect(await Promise.race([duplicate.ended(), duplicate.sync()])).toBe('hosting')
    }
    await refuseDuplicate()
    expect((await host!.sync()).duel?.code).toBe(duel)

    if (lost !== 'table') {
      host!.ws.close()
      await host!.closed
      await until(async () => !(await guest!.sync()).people[0]?.connected)
    }
    if (lost !== 'pod') {
      await dropTable(tableHost, 1, tableGuest)
    }
    if (lost === 'both') {
      const refreshed = connect(code, cookies[0]!)
      expect((await refreshed.sync()).duel?.code).toBe(duel)
      const freshTable = connectTable(duel, cookies[0]!, { page: refreshed.pageId }, server.base)
      expect(await freshTable.sync()).toMatchObject({
        stage: 'lobby',
        last: { how: 'host-reloaded' },
      })
      expect((await refreshed.say({ type: 'return', code: duel })).duel).toBeNull()
      return
    }
    await refuseDuplicate()
    const back = lost === 'pod' ? connect(code, cookies[0]!, 'v=1', host!.pageId) : host!
    expect((await back.sync()).duel?.code).toBe(duel)
    if (lost === 'table') {
      tableHost = connectTable(duel, cookies[0]!, { page: host!.pageId, game: 1 }, server.base)
      expect(await tableHost.sync()).toMatchObject({ stage, game: 1 })
    }
    expect(await tableGuest.sync()).toMatchObject({ stage, game: 1 })

    if (stage === 'starting') {
      await tableHost.say({ type: 'started', game: 1 })
    }
    expect(await tableHost.say({ type: 'finished', game: 1, winner: 2 })).toMatchObject({
      stage: 'lobby',
      last: { how: 'won' },
    })
    expect((await back.say({ type: 'return', code: duel })).duel).toBeNull()
  },
)

test('a cancelled or expired reservation releases both players and keeps their decks', async () => {
  const clock = relayClock()
  try {
    const { pages, cookies, decks } = await finishedDraft(2)
    const [host, guest] = pages
    await host!.say({ type: 'challenge', seat: 1 })
    const first = (await guest!.say({ type: 'challenge', seat: 0 })).duel!.code
    const guestTable = connectTable(first, cookies[1]!, {}, server.base)
    await guestTable.sync()
    const cancel = await guest!.say({ type: 'return', code: first })
    expect(cancel.duel).toBeNull()
    expect(cancel.deck).toEqual(decks[1]!)
    expect((await host!.sync()).duel).toBeNull()
    expect(await guestTable.ended()).toBe('gone')

    // Called off while it is dealt: the other page must not take the closed table for a fault.
    await guest!.say({ type: 'challenge', seat: 0 })
    const dealt = (await host!.say({ type: 'challenge', seat: 1 })).duel!.code
    const dealing = connectTable(dealt, cookies[0]!, {}, server.base)
    const leaver = connectTable(dealt, cookies[1]!, {}, server.base)
    await leaver.sync()
    expect(await dealing.say({ type: 'start' })).toMatchObject({ stage: 'starting' })
    leaver.ws.send(JSON.stringify({ type: 'leave' }))
    expect(await dealing.ended()).toBe('gone')
    expect(dealing.events.at(-1)).toMatchObject({
      type: 'table',
      table: { stage: 'lobby', last: { how: 'stopped', game: 1 } },
    })
    await guest!.sync()

    await guest!.say({ type: 'challenge', seat: 0 })
    const second = (await host!.say({ type: 'challenge', seat: 1 })).duel!.code
    const tableHost = connectTable(second, cookies[0]!, {}, server.base)
    await tableHost.sync()
    await pass(clock, HOST_GRACE_MS - 1, host!, guest!, tableHost)
    clock.advance(1)
    expect(await tableHost.ended()).toBe('gone')
    expect(await host!.sync()).toMatchObject({ duel: null, deck: decks[0] })
    expect(await guest!.sync()).toMatchObject({ duel: null, deck: decks[1] })
  } finally {
    clock.restore()
  }
})

test('after the draft a pod waits ten minutes for its host, and one minute during a game', async () => {
  const clock = relayClock()
  try {
    const { code, pages, cookies } = await finishedDraft(2)
    const [host, guest] = pages
    const away = async (page: ReturnType<typeof connect>) => {
      page.ws.close()
      await page.closed
      await until(async () => !(await guest!.sync()).people[0]?.connected)
    }
    await away(host!)
    await pass(clock, LOBBY_GRACE_MS - 1, guest!)
    const back = connect(code, cookies[0]!, 'v=1', host!.pageId)
    await back.say({ type: 'challenge', seat: 1 })
    const duel = (await guest!.say({ type: 'challenge', seat: 0 })).duel!.code
    const tableHost = connectTable(duel, cookies[0]!, {}, server.base)
    const tableGuest = connectTable(duel, cookies[1]!, {}, server.base)
    await tableGuest.sync()
    await tableHost.say({ type: 'start' }, { type: 'started', game: 1 })
    await away(back)
    await pass(clock, HOST_GRACE_MS - 1, guest!, tableHost, tableGuest)
    clock.advance(1)
    expect(await guest!.ended()).toBe('hostLeft')
  } finally {
    clock.restore()
  }
})

test("a pod waits on for its host when the last pair's game ends meanwhile", async () => {
  const clock = relayClock()
  try {
    const { pages, cookies } = await finishedDraft(3)
    const [host, ben, cam] = pages
    await ben!.say({ type: 'challenge', seat: 2 })
    const duel = (await cam!.say({ type: 'challenge', seat: 1 })).duel!.code
    const tableHost = connectTable(duel, cookies[1]!, {}, server.base)
    const tableGuest = connectTable(duel, cookies[2]!, {}, server.base)
    await tableGuest.sync()
    await tableHost.say({ type: 'start' }, { type: 'started', game: 1 })
    host!.ws.close()
    await host!.closed
    await until(async () => !(await ben!.sync()).people[0]?.connected)
    await pass(clock, 20_000, ben!, cam!, tableHost, tableGuest)
    await tableHost.say({ type: 'finished', game: 1, winner: 2 })
    await pass(clock, LOBBY_GRACE_MS - 20_001, ben!, cam!, tableHost, tableGuest)
    expect((await ben!.sync()).people).toHaveLength(3)
    clock.advance(1)
    expect(await ben!.ended()).toBe('hostLeft')
  } finally {
    clock.restore()
  }
})

test('a played draft game closes a minute after its host leaves', async () => {
  const clock = relayClock()
  try {
    const { pages, cookies } = await finishedDraft(2)
    const [host, guest] = pages
    await host!.say({ type: 'challenge', seat: 1 })
    const duel = (await guest!.say({ type: 'challenge', seat: 0 })).duel!.code
    const tableHost = connectTable(duel, cookies[0]!, {}, server.base)
    const tableGuest = connectTable(duel, cookies[1]!, {}, server.base)
    await tableGuest.sync()
    await tableHost.say({ type: 'start' }, { type: 'started', game: 1 })
    await tableHost.say({ type: 'finished', game: 1, winner: 2 })
    tableHost.ws.close()
    await tableHost.closed
    await until(async () => !(await tableGuest.seat(1)).connected)
    await pass(clock, HOST_GRACE_MS - 1, host!, guest!, tableGuest)
    expect(await tableGuest.sync()).toMatchObject({ stage: 'lobby', hostGraceMs: HOST_GRACE_MS })
    clock.advance(1)
    expect(await tableGuest.ended()).toBe('hostLeft')
  } finally {
    clock.restore()
  }
})

test('a return from no game changes nothing and is answered', async () => {
  const owner = await browser()
  const page = connect(await create(owner), owner)
  const before = await page.sync()
  const { length } = page.texts
  expect(await page.say({ type: 'return', code: '0'.repeat(32) })).toEqual(before)
  expect(page.texts).toHaveLength(length + 1)
})

const draftGames = async () =>
  ((await (await server.request('/api/health')).json()) as { draftGames: number }).draftGames

test('closing a pod leaves its active game to the ordinary table lifecycle', async () => {
  const clock = relayClock()
  try {
    const { pages, cookies } = await finishedDraft(2)
    const [host, guest] = pages
    await host!.say({ type: 'challenge', seat: 1 })
    const code = (await guest!.say({ type: 'challenge', seat: 0 })).duel!.code
    const tableHost = connectTable(code, cookies[0]!, {}, server.base)
    const tableGuest = connectTable(code, cookies[1]!, {}, server.base)
    await tableGuest.sync()
    expect(await draftGames()).toBe(0)
    await tableHost.say({ type: 'start' }, { type: 'started', game: 1 })

    host!.ws.send(JSON.stringify({ type: 'close' }))
    expect(await guest!.ended()).toBe('hostLeft')
    await pass(clock, HOST_GRACE_MS, tableHost, tableGuest)
    expect(await tableGuest.sync()).toMatchObject({ stage: 'playing', game: 1 })
    // A restart would end this game, also without its pod.
    expect(await draftGames()).toBe(1)
    expect(await tableHost.say({ type: 'finished', game: 1, winner: 2 })).toMatchObject({
      stage: 'lobby',
      last: { how: 'won' },
    })
    expect(await draftGames()).toBe(0)
  } finally {
    clock.restore()
  }
})

/** Starts a server that keeps its pods, and returns how to replace it with the next one. */
async function restartable() {
  const file = join(mkdtempSync(join(tmpdir(), 'forge-web-pods-')), 'tables.json')
  relay.stop()
  await server.stop()
  // An older server has already stopped, so this one waits for nobody.
  writeFileSync(file, JSON.stringify({ version: 1, savedAt: Date.now(), tables: [] }))
  start(file)
  return {
    file,
    stop() {
      relay.stop()
      void server.stop()
    },
    start: () => start(file),
  }
}

test('a restart during the picks keeps the people, their offers and a pending pick', async () => {
  const next = await restartable()
  const [owner, visitor] = await Promise.all([browser(), browser()])
  const code = await create(owner)
  const host = connect(code, owner)
  const guest = connect(code, visitor)
  await guest.say({ type: 'name', name: 'Ben' })
  await host.say({ type: 'swap', from: 0, to: 6 })
  await host.say(firstCommit(await host.sync()))
  const pick = { turn: 0, packId: 1, slot: 0, card: 'Private card 1.0', sideboard: true }
  await guest.say({ type: 'pick', pick })
  const before = [await host.sync(), await guest.sync()]
  expect(before[0]!.recovery?.pending).toEqual([{ seat: 1, ...pick }])

  next.stop()
  expect(await Promise.all([host.ended(), guest.ended()])).toEqual([1012, 1012])
  next.start()
  const back = [
    connect(code, owner, 'v=1', host.pageId),
    connect(code, visitor, 'v=1', guest.pageId),
  ]
  await Promise.all(back.map((page) => page.sync()))
  expect([await back[0]!.sync(), await back[1]!.sync()]).toEqual(before)
  expect(await connect(code, await browser()).ended()).toBe('started')
  // The host's page goes on from the same revision.
  const { checkpoint, pending } = before[0]!.recovery!
  const done = await back[0]!.say({
    type: 'commit',
    revision: before[0]!.revision,
    checkpoint: { ...checkpoint, picks: pending },
    views: [offer(6), { ...offer(1), pack: [], packId: null, pool: [pick.card] }],
  })
  expect(done.recovery).toMatchObject({ checkpoint: { picks: pending }, pending: [] })
})

test.each([
  ['without a digest keeps its engine', undefined, false],
  ['with a digest can go on with another engine', 'digest', true],
])('a saved draft %s', async (_, viewsDigest, moves) => {
  const next = await restartable()
  const [owner, visitor] = await Promise.all([browser(), browser()])
  const code = await create(owner)
  const host = connect(code, owner)
  const guest = connect(code, visitor)
  await guest.sync()
  const first = firstCommit(await host.sync())
  await host.say({ ...first, checkpoint: { ...first.checkpoint, viewsDigest } })
  const pick = { turn: 0, packId: 1, slot: 0, card: 'Private card 1.0', sideboard: false }
  await guest.say({ type: 'pick', pick })
  next.stop()
  // A server from before the digest wrote exactly this file.
  expect(readFileSync(next.file, 'utf8').includes('viewsDigest')).toBe(moves)
  next.start()
  const back = connect(code, owner, 'v=1', host.pageId)
  const { revision, recovery } = await back.sync()
  const { checkpoint, pending } = recovery!
  expect(checkpoint.viewsDigest).toBe(viewsDigest)
  const commit = {
    ...first,
    revision,
    checkpoint: { ...checkpoint, picks: pending, viewsDigest: 'next' },
  }
  const other = { releaseId: 'other-release', catalogVersion: 'other-catalog' }
  const reseeded = { ...commit.checkpoint, ...other, seed: 1 }
  expect((await back.say({ ...commit, checkpoint: reseeded })).revision).toBe(revision)
  const moved = await back.say({ ...commit, checkpoint: { ...commit.checkpoint, ...other } })
  expect(moved.revision).toBe(moves ? revision + 1 : revision)
  if (!moves) {
    expect((await back.say(commit)).recovery).toEqual({
      checkpoint: commit.checkpoint,
      pending: [],
    })
  }
})

test('a restart during a game returns both players to the pod with their decks', async () => {
  const next = await restartable()
  const { code, pages, cookies, decks } = await finishedDraft(2)
  await pages[0]!.say({ type: 'challenge', seat: 1 })
  const { duel } = await pages[1]!.say({ type: 'challenge', seat: 0 })
  const player = connectTable(duel!.code, cookies[0]!, { page: pages[0]!.pageId }, server.base)
  await connectTable(duel!.code, cookies[1]!, { as: 1 }, server.base).sync()
  expect(await player.say({ type: 'start' }, { type: 'started', game: 1 })).toMatchObject({
    stage: 'playing',
  })

  next.stop()
  expect(await player.ended()).toBe('restart')
  expect(await Promise.all(pages.map((page) => page.ended()))).toEqual([1012, 1012])
  // The pages see their pod again without waiting for the next server.
  for (const { texts } of pages) {
    expect(PodStateSchema.parse(JSON.parse(texts.at(-1)!)).duel).toBeNull()
  }
  expect(readFileSync(next.file, 'utf8')).not.toContain(duel!.code)

  next.start()
  // The page of the ended game is gone, so nothing may hold its host to that page.
  const [ann, ben] = cookies.map((cookie) => connect(code, cookie))
  for (const [seat, page] of [ann!, ben!].entries()) {
    expect(await page.sync()).toMatchObject({ you: seat, duel: null, deck: decks[seat]! })
  }
  await ann!.say({ type: 'challenge', seat: 1 })
  const again = (await ben!.say({ type: 'challenge', seat: 0 })).duel!
  expect(again.code).not.toBe(duel!.code)
  expect(await connectTable(again.code, cookies[0]!, {}, server.base).sync()).toMatchObject({
    stage: 'lobby',
    game: 0,
  })
})

test('a new server takes the pods over from a running one, and neither calls a paused pod gone', async () => {
  const next = await restartable()
  const [owner, other] = await Promise.all([browser(), browser()])
  const code = await create(owner)
  const host = connect(code, owner)
  await host.sync()
  const [old, oldServer] = [relay, server]
  const status = async () => (await server.request(`${POD_SOCKET}${code}`)).status
  next.start()
  expect(await status()).toBe(503)
  const meanwhile = connect(await create(other), other)

  old.stop()
  expect(await host.ended()).toBe(1012)
  expect((await oldServer.request(`${POD_SOCKET}${code}`)).status).toBe(503)
  const refused = await oldServer.post(
    '/api/friends/pods',
    { name: 'Ann' },
    { Origin: ORIGIN, Cookie: owner },
  )
  expect(refused.status).toBe(503)
  void oldServer.stop()
  await relay.waitForHandover()
  expect(await connect(code, owner).sync()).toMatchObject({ you: 0, view: null })
  expect(await meanwhile.sync()).toMatchObject({ you: 0 })
  expect(await connect('unknown', owner).ended()).toBe('gone')
})

test('after a restart the host of a pod that has not started has ten minutes to come back', async () => {
  const next = await restartable()
  const [owner, visitor] = await Promise.all([browser(), browser()])
  const code = await create(owner)
  await connect(code, owner).sync()
  await connect(code, visitor).sync()
  next.stop()
  const clock = relayClock()
  try {
    next.start()
    const guest = connect(code, visitor)
    await guest.sync()
    await pass(clock, LOBBY_GRACE_MS - 1, guest)
    expect((await guest.sync()).people).toHaveLength(2)
    clock.advance(1)
    expect(await guest.ended()).toBe('hostLeft')
  } finally {
    clock.restore()
  }
})

test.each([
  ['without pods', undefined],
  ['with pods it cannot read', [{ code: 1 }]],
])('a file %s still restores its tables', async (_, pods) => {
  const next = await restartable()
  const owner = await browser()
  const code = await create(owner)
  const made = await server.post(
    '/api/friends/tables',
    { format: 'commander', name: 'Ann' },
    { Origin: ORIGIN, Cookie: owner },
  )
  const table = ((await made.json()) as { code: string }).code
  await connectTable(table, owner, {}, server.base).sync()
  next.stop()
  const saved = JSON.parse(readFileSync(next.file, 'utf8')) as { pods: unknown[] }
  expect(saved.pods).toHaveLength(1)
  writeFileSync(next.file, JSON.stringify({ ...saved, pods }))
  next.start()
  expect(await connectTable(table, owner, {}, server.base).sync()).toMatchObject({ you: 1 })
  expect(await connect(code, owner).ended()).toBe('gone')
})

const spyOnLog = () => spyOn(Logger.prototype, 'info').mockImplementation(() => {})

const linesOf = (info: ReturnType<typeof spyOnLog>, message: string) =>
  info.mock.calls.flatMap(([logged, fields]) => (logged === message ? [fields] : []))

const hostId = (cookie: string) =>
  createHash('sha256').update(cookie.split('=')[1]!).digest('hex').slice(0, 12)

/** A lobby that had two guests, one at a time, and whose host left. */
const UNSTARTED = {
  stage: 'lobby',
  guests: 2,
  hostDevice: 'tablet',
  guestDevices: 'phone,desktop',
  peak: 2,
  computers: undefined,
  picks: 0,
  games: 0,
  durationS: expect.any(Number),
  open: 0,
}

async function lobbyWithTwoVisits() {
  const [owner, first, second] = await Promise.all([browser(), browser(), browser()])
  const code = await create(owner)
  const host = connect(code, owner, 'v=1&device=tablet')
  const guest = connect(code, first, 'v=1&device=phone')
  await guest.sync()
  guest.ws.send(JSON.stringify({ type: 'leave' }))
  await guest.ended()
  const next = connect(code, second, 'v=1&device=desktop')
  await next.sync()
  // Coming back to a seat is not another guest.
  await connect(code, second).sync()
  return { code, host, cookies: [owner, first, second] as const }
}

test('a closed pod writes one line without its code, names or cookies', async () => {
  using info = spyOnLog()
  const { code, host, cookies } = await lobbyWithTwoVisits()
  host.ws.send(JSON.stringify({ type: 'close' }))
  await host.ended()
  relay.stop()
  const lines = linesOf(info, 'Pod closed')
  expect(lines).toEqual([{ ...UNSTARTED, reason: 'host-closed', host: hostId(cookies[0]) }])
  const text = JSON.stringify(lines)
  for (const secret of [code, 'Ann', 'Player', ...cookies.map((c) => c.split('=')[1]!)]) {
    expect(text).not.toContain(secret)
  }
})

test.each(['host-gone', 'incompatible', 'shutdown'])(
  'a draft that ends as %s writes one line',
  async (reason) => {
    using info = spyOnLog()
    const [owner, visitor] = await Promise.all([browser(), browser()])
    const code = await create(owner)
    const host = connect(code, owner)
    const guest = connect(code, visitor)
    await guest.sync()
    await host.say(firstCommit(await host.sync()))
    if (reason === 'shutdown') {
      relay.stop()
    } else if (reason === 'incompatible') {
      host.ws.send(JSON.stringify({ type: 'close', incompatible: true }))
    } else {
      const clock = relayClock()
      try {
        host.ws.close()
        await host.closed
        await until(async () => !(await guest.sync()).people[0]?.connected)
        // The timer started before the clock, so a new connection and its loss restart it.
        const back = connect(code, owner)
        await back.sync()
        back.ws.close()
        await back.closed
        await until(async () => !(await guest.sync()).people[0]?.connected)
        await pass(clock, HOST_GRACE_MS - 1, guest)
        clock.advance(1)
      } finally {
        clock.restore()
      }
    }
    await guest.closed
    relay.stop()
    expect(linesOf(info, 'Pod closed')).toEqual([
      {
        reason,
        host: hostId(owner),
        stage: 'drafting',
        guests: 1,
        hostDevice: 'unknown',
        guestDevices: 'unknown',
        peak: 2,
        computers: 6,
        picks: 0,
        games: 0,
        durationS: expect.any(Number),
        open: 0,
      },
    ])
  },
)

test.each([
  ['its host closes it', 'host-closed'],
  ['the server stops', 'shutdown'],
])('when %s, a pod line says how far the draft came and its games', async (_, reason) => {
  using info = spyOnLog()
  const { pages, cookies } = await finishedDraft(2)
  const [host, guest] = pages
  await host!.say({ type: 'challenge', seat: 1 })
  const code = (await guest!.say({ type: 'challenge', seat: 0 })).duel!.code
  const tableHost = connectTable(code, cookies[0]!, {}, server.base)
  await connectTable(code, cookies[1]!, {}, server.base).sync()
  await tableHost.say({ type: 'start' }, { type: 'started', game: 1 })
  if (reason === 'host-closed') {
    host!.ws.send(JSON.stringify({ type: 'close' }))
    await guest!.ended()
  }
  relay.stop()
  expect(linesOf(info, 'Pod closed')).toEqual([
    expect.objectContaining({ reason, stage: 'playing', computers: 6, picks: 1, games: 1 }),
  ])
  expect(linesOf(info, 'Table closed')).toEqual([expect.objectContaining({ pod: true })])
})

test.each(['the numbers of', 'a file without numbers from'])(
  'a restart writes no pod line, and keeps %s the pod',
  async (kind) => {
    const next = await restartable()
    using info = spyOnLog()
    const { code, cookies } = await lobbyWithTwoVisits()
    next.stop()
    expect(linesOf(info, 'Pod closed')).toEqual([])
    const saved = JSON.parse(readFileSync(next.file, 'utf8')) as {
      pods: {
        createdAt?: number
        guests?: number
        peak?: number
        games?: number
        hostDevice?: unknown
        guestDevices?: unknown
      }[]
    }
    const pod = saved.pods[0]!
    expect(pod).toMatchObject({ guests: 2, peak: 2, games: 0 })
    pod.createdAt = Date.now() - 3_600_000
    // Unlike what a file without these numbers gets.
    pod.peak = 5
    pod.games = 3
    if (kind === 'a file without numbers from') {
      delete pod.createdAt
      delete pod.guests
      delete pod.peak
      delete pod.games
      delete pod.hostDevice
      delete pod.guestDevices
    }
    writeFileSync(next.file, JSON.stringify(saved))
    next.start()
    const host = connect(code, cookies[0])
    await host.sync()
    host.ws.send(JSON.stringify({ type: 'close' }))
    await host.ended()
    const old = kind === 'a file without numbers from'
    const [line] = linesOf(info, 'Pod closed') as { durationS: number }[]
    // Before the matcher below, which writes itself into what it matched.
    expect(line!.durationS >= 3600).toBe(!old)
    // An old file seats one guest, the one who is still there.
    expect(line).toMatchObject({
      ...UNSTARTED,
      reason: 'host-closed',
      guests: old ? 1 : 2,
      hostDevice: old ? 'unknown' : 'tablet',
      guestDevices: old ? '' : 'phone,desktop',
      peak: old ? 2 : 5,
      games: old ? 0 : 3,
    })
    expect(linesOf(info, 'Pod closed')).toHaveLength(1)
  },
)
