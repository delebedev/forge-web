import { afterEach, expect, test } from 'bun:test'
import { startProblem, TABLE_FRAME, type TableCommand } from '../../contract/table-wire.ts'
import {
  LEAVE,
  connect,
  create,
  browser,
  deck,
  drop,
  kinds,
  newPage,
  playing,
  post,
  seated,
  start,
  stop,
  until,
  type Page,
} from '../test/table-pages.ts'

afterEach(stop)

test('only a known browser on this origin creates a table, one at a time', async () => {
  start()
  const host = await browser()
  const wanted = { format: 'commander', name: 'Ann' }
  expect((await post(host, wanted, 'http://elsewhere.example')).status).toBe(403)
  expect((await post(null, wanted)).status).toBe(401)
  expect((await post(host, { format: 'commander', name: ' ' })).status).toBe(400)
  expect((await post(host, { ...wanted, name: 'x'.repeat(5000) })).status).toBe(400)
  const code = await create(host)
  const again = await post(host, wanted)
  expect(again.status).toBe(409)
  expect(await again.json()).toEqual({ code })
  expect((await post(host, wanted)).status).toBe(409)
  expect((await post(host, wanted)).status).toBe(429)
  expect(await connect(code, null).ended()).toBe(1002)
})

test('caps table creation by address across browser sessions', async () => {
  start()
  for (let count = 0; count < 30; count++) {
    await create(await browser())
  }
  expect((await post(await browser(), { format: 'commander', name: 'Ann' })).status).toBe(429)
})

test('one link seats three guests in the lowest open seats and everyone sees the whole table', async () => {
  start()
  const cookies = await Promise.all([browser(), browser(), browser(), browser(), browser()])
  const code = await create(cookies[0]!)
  const host = connect(code, cookies[0]!)
  expect(await host.sync()).toEqual({
    format: 'commander',
    stage: 'lobby',
    game: 0,
    you: 1,
    last: null,
    hostGraceMs: 60_000,
    groupStart: expect.any(String),
    seats: [1, 2, 3, 4].map((seat) => ({
      seat,
      kind: seat === 1 ? 'person' : 'open',
      name: seat === 1 ? 'Ann' : null,
      host: seat === 1,
      deck: null,
      ready: false,
      connected: seat === 1,
      link: seat === 1 ? 1 : 0,
      left: false,
      player: null,
    })),
  })
  await host.say({ type: 'computer', seat: 2, deck: deck('Robots') })
  const third = connect(code, cookies[1]!)
  expect((await third.sync()).you).toBe(3)
  await host.say({ type: 'seat', seat: 2, to: 'open' })
  const second = connect(code, cookies[2]!)
  expect((await second.sync()).you).toBe(2)
  const fourth = connect(code, cookies[3]!)
  expect((await fourth.sync()).you).toBe(4)
  expect(await connect(code, cookies[4]!).ended()).toBe('full')

  // A name stays unique at the table and within its length.
  await second.say({ type: 'name', name: 'ann' })
  await third.say({ type: 'name', name: 'A'.repeat(24) })
  await fourth.say({ type: 'name', name: 'A'.repeat(24) })
  const { seats } = await host.sync()
  expect(seats.map(({ name }) => name)).toEqual([
    'Ann',
    'ann 2',
    'A'.repeat(24),
    `${'A'.repeat(22)} 2`,
  ])
  for (const guest of [second, third, fourth]) {
    expect((await guest.sync()).seats).toEqual(seats)
  }

  third.ws.send(LEAVE)
  expect(await third.ended()).toBe('left')
  expect(kinds(await host.sync())).toEqual(['person', 'person', 'open', 'person'])
  expect((await connect(code, cookies[4]!).sync()).you).toBe(3)
})

test('a constructed table has two seats, and the other two stay closed', async () => {
  start()
  const cookies = await Promise.all([browser(), browser(), browser()])
  const code = await create(cookies[0]!, 'constructed')
  const host = connect(code, cookies[0]!)
  expect((await host.sync()).groupStart).toBeUndefined()
  const closed = ['person', 'open', 'closed', 'closed'] as const
  expect(
    kinds(
      await host.say(
        { type: 'seat', seat: 3, to: 'open' },
        { type: 'computer', seat: 4, deck: deck('Robots') },
      ),
    ),
  ).toEqual([...closed])
  expect((await connect(code, cookies[1]!).sync()).you).toBe(2)
  expect(await connect(code, cookies[2]!).ended()).toBe('full')
})

test('a Limited table deals to two people and cannot seat a computer', async () => {
  start()
  const cookies = await Promise.all([browser(), browser(), browser()])
  const code = await create(cookies[0]!, 'draft')
  const host = connect(code, cookies[0]!)
  const waiting = await host.say(
    { type: 'computer', seat: 2, deck: deck('Robots') },
    { type: 'seat', seat: 3, to: 'open' },
    { type: 'deck', deck: deck('Host') },
    { type: 'start' },
  )
  expect(waiting.format).toBe('draft')
  expect(waiting.stage).toBe('lobby')
  expect(kinds(waiting)).toEqual(['person', 'open', 'closed', 'closed'])

  const guest = connect(code, cookies[1]!)
  expect((await guest.sync()).you).toBe(2)
  expect(await connect(code, cookies[2]!).ended()).toBe('full')
  await guest.say({ type: 'deck', deck: deck('Guest') }, { type: 'ready', ready: true })
  expect((await host.say({ type: 'start' })).stage).toBe('starting')
  expect(host.events.find(({ type }) => type === 'deal')).toEqual({
    type: 'deal',
    game: 1,
    format: 'draft',
    players: [
      { seat: 1, person: true, deck: deck('Host') },
      { seat: 2, person: true, deck: deck('Guest') },
    ],
  })
})

test('a start waits for everyone, numbers the players and gives lists to the host alone', async () => {
  start()
  const { host, guests } = await seated(2)
  const [second, third] = guests as [Page, Page]
  // A new deck takes ready back, and nobody is ready without a deck.
  await third.say({ type: 'deck', deck: null }, { type: 'ready', ready: true })
  expect(await third.seat(3)).toMatchObject({ deck: null, ready: false })
  expect((await host.say({ type: 'start' })).stage).toBe('lobby')
  await third.say({ type: 'ready', ready: true }, { type: 'deck', deck: deck('Third') })
  expect((await host.say({ type: 'start' })).stage).toBe('lobby')
  await third.say({ type: 'ready', ready: true })

  second.ws.send(LEAVE)
  await second.closed
  expect((await host.say({ type: 'start' })).stage).toBe('lobby')
  await host.say(
    { type: 'seat', seat: 2, to: 'closed' },
    { type: 'computer', seat: 4, deck: deck('Robots') },
  )
  expect(startProblem((await host.sync()).seats)).toBeNull()

  const before = host.events.length
  const state = await host.say({ type: 'start' }, { type: 'start' })
  expect(state).toMatchObject({ stage: 'starting', game: 1 })
  expect(state.seats.map(({ player }) => player)).toEqual([1, null, 2, 3])
  const [turned, deal] = host.events.slice(before)
  expect(turned).toMatchObject({ type: 'table', table: { stage: 'starting' } })
  expect(deal).toEqual({
    type: 'deal',
    game: 1,
    format: 'commander',
    players: [
      { seat: 1, person: true, deck: deck('Host') },
      { seat: 3, person: true, deck: deck('Third') },
      { seat: 4, person: false, deck: deck('Robots') },
    ],
  })
  expect(host.events.filter(({ type }) => type === 'deal')).toHaveLength(1)
  await third.sync()
  expect(third.texts.join()).not.toContain('Secret')
  expect(third.events.every(({ type }) => type === 'table')).toBe(true)
})

test('Commander starts with the ready group and leaves empty seats open for the next game', async () => {
  start()
  const { host, code, guests } = await seated(1)
  const first = guests[0]!
  const beforeJoin = await host.say(
    { type: 'seat', seat: 3, to: 'open' },
    { type: 'seat', seat: 4, to: 'open' },
  )
  expect(beforeJoin.groupStart).toEqual(expect.any(String))

  const third = connect(code, await browser())
  await third.say({ type: 'deck', deck: deck('Third') }, { type: 'ready', ready: true })
  const changed = await host.say({ type: 'start', groupStart: beforeJoin.groupStart })
  expect(changed).toMatchObject({ stage: 'lobby', game: 0, startChanged: true })
  expect(host.events.filter(({ type }) => type === 'deal')).toHaveLength(0)

  await third.say({ type: 'ready', ready: false })
  const unready = await host.sync()
  expect((await host.say({ type: 'start', groupStart: unready.groupStart })).stage).toBe('lobby')
  await third.say({ type: 'ready', ready: true })
  first.ws.send(LEAVE)
  expect(await first.ended()).toBe('left')

  const ready = await host.sync()
  expect((await host.say({ type: 'start' })).stage).toBe('lobby')
  const dealt = await host.say({ type: 'start', groupStart: ready.groupStart })
  expect(dealt).toMatchObject({ stage: 'starting', game: 1 })
  expect(kinds(dealt)).toEqual(['person', 'open', 'person', 'open'])
  expect(dealt.seats.map(({ player }) => player)).toEqual([1, null, 2, null])
  expect(host.events.filter(({ type }) => type === 'deal')).toEqual([
    {
      type: 'deal',
      game: 1,
      format: 'commander',
      players: [
        { seat: 1, person: true, deck: deck('Host') },
        { seat: 3, person: true, deck: deck('Third') },
      ],
    },
  ])
  await third.sync()
  expect(third.texts.join()).not.toContain('Secret')

  const returning = await browser()
  expect(await connect(code, returning).ended()).toBe('started')
  expect(
    (await host.say({ type: 'started', game: 1 }, { type: 'finished', game: 1, winner: 2 })).last,
  ).toMatchObject({ how: 'won', name: 'Player 3' })
  const second = connect(code, returning)
  expect((await second.sync()).you).toBe(2)
  await second.say({ type: 'deck', deck: deck('Second') }, { type: 'ready', ready: true })
  await third.say({ type: 'ready', ready: true })
  const again = await host.sync()
  expect(
    (await host.say({ type: 'start', groupStart: again.groupStart })).seats.map(
      ({ player }) => player,
    ),
  ).toEqual([1, 2, 3, null])
})

test('host commands from a guest change nothing', async () => {
  start()
  const { host, guests } = await seated(2)
  const commands: TableCommand[] = [
    { type: 'seat', seat: 4, to: 'open' },
    { type: 'computer', seat: 4, deck: deck('Robots') },
    { type: 'remove', seat: 3 },
    { type: 'start' },
    { type: 'close' },
  ]
  const lobby = await host.sync()
  expect(await guests[0]!.say(...commands)).toEqual({ ...lobby, you: 2 })
  await host.say({ type: 'start' })
  const starting = await guests[0]!.say(
    { type: 'started', game: 1 },
    { type: 'failed', game: 1, player: 1 },
    { type: 'stop', game: 1 },
  )
  expect(starting.stage).toBe('starting')
  await host.say({ type: 'started', game: 1 })
  const state = await guests[0]!.say(...commands, { type: 'finished', game: 1, winner: 2 })
  expect(state).toMatchObject({ stage: 'playing', last: null })
  expect(await host.sync()).toEqual({ ...state, you: 1 })
})

test('a late, repeated or misplaced host command changes nothing', async () => {
  start()
  const { host, guests } = await seated(1)
  const unchanged = async (...commands: TableCommand[]) => {
    const before = await host.sync()
    const answers = host.events.length
    expect(await host.say(...commands)).toEqual(before)
    // Each one is answered with the table as it is.
    expect(host.events.length).toBe(answers + commands.length)
  }
  await unchanged(
    { type: 'started', game: 1 },
    { type: 'failed', game: 1, player: null },
    { type: 'finished', game: 1, winner: 1 },
    { type: 'stop', game: 1 },
    { type: 'seat', seat: 1, to: 'open' },
    { type: 'computer', seat: 2, deck: deck('Robots') },
    { type: 'remove', seat: 1 },
    { type: 'remove', seat: 3 },
    { type: 'leave' },
  )
  await host.say({ type: 'start' })
  await unchanged(
    { type: 'start' },
    { type: 'started', game: 2 },
    { type: 'finished', game: 1, winner: 1 },
    { type: 'seat', seat: 3, to: 'open' },
    { type: 'computer', seat: 3, deck: deck('Robots') },
    { type: 'remove', seat: 2 },
    { type: 'deck', deck: null },
  )
  await host.say({ type: 'started', game: 1 })
  await unchanged(
    { type: 'started', game: 1 },
    { type: 'failed', game: 2, player: null },
    { type: 'finished', game: 2, winner: 1 },
    { type: 'finished', game: 1, winner: 3 },
    { type: 'stop', game: 2 },
  )
  // After the game people keep their seats, and only the guest has to be ready again.
  const over = await host.say({ type: 'finished', game: 1, winner: 2 })
  expect(over).toMatchObject({ stage: 'lobby', last: { how: 'won', game: 1, name: 'Player 2' } })
  expect(over.seats.map(({ ready, player }) => [ready, player])).toEqual([
    [true, null],
    [false, null],
    [false, null],
    [false, null],
  ])
  await unchanged({ type: 'finished', game: 1, winner: 1 }, { type: 'stop', game: 1 })

  const again = async () => {
    await guests[0]!.say({ type: 'ready', ready: true })
    return (await host.say({ type: 'start' })).game
  }
  expect(await again()).toBe(2)
  const failed = await host.say({ type: 'failed', game: 2, player: 2 })
  expect(failed.last).toEqual({
    how: 'failed',
    game: 2,
    refused: { name: 'Player 2', deck: failed.seats[1]!.deck! },
  })
  expect(failed.seats[1]).toMatchObject({ kind: 'person', ready: false })
  expect(await again()).toBe(3)
  expect((await host.say({ type: 'stop', game: 3 })).last).toEqual({ how: 'stopped', game: 3 })
  expect(await again()).toBe(4)
  const drawn = await host.say(
    { type: 'started', game: 4 },
    { type: 'finished', game: 4, winner: null },
  )
  expect(drawn).toMatchObject({ stage: 'lobby', last: { how: 'draw', game: 4 } })

  expect(await again()).toBe(5)
  const broken = await host.say(
    { type: 'started', game: 5 },
    { type: 'failed', game: 5, player: null },
  )
  expect(broken).toMatchObject({
    stage: 'lobby',
    last: { how: 'failed', game: 5, begun: true, refused: null },
    seats: drawn.seats.map(({ name, deck }) => ({ name, deck })),
  })
  expect(await guests[0]!.sync()).toMatchObject({ stage: 'lobby', last: broken.last })
  await unchanged({ type: 'failed', game: 5, player: null })

  // Two computers with one deck, and a person who wants the same name, stay apart.
  await host.say(
    { type: 'computer', seat: 3, deck: deck('Robots - Iron and steam') },
    { type: 'computer', seat: 4, deck: deck('Robots - Iron and steam') },
  )
  const named = await guests[0]!.say({ type: 'name', name: 'robots' })
  expect(named.seats.slice(1).map(({ name }) => name)).toEqual(['robots 3', 'Robots', 'Robots 2'])
  expect(await again()).toBe(6)
  const beaten = await host.say(
    { type: 'started', game: 6 },
    { type: 'finished', game: 6, winner: 3 },
  )
  expect(beaten.last).toEqual({ how: 'won', game: 6, name: 'Robots' })
  expect(await again()).toBe(7)
  const outlasted = await host.say(
    { type: 'started', game: 7 },
    { type: 'finished', game: 7, winner: 'computers' },
  )
  expect(outlasted.last).toEqual({ how: 'computers', game: 7 })
})

test('a guest packet carries its real seat and a host packet reaches only the seat it names', async () => {
  start()
  const { code, cookies, host, guests } = await playing(3)
  const [second, third, fourth] = guests as [Page, Page, Page]
  for (const claimed of [0, 1, 2, 4, 255]) {
    await third.packet(claimed, TABLE_FRAME, claimed, 9)
  }
  await host.sync()
  expect(host.packets).toEqual([0, 1, 2, 4, 255].map((claimed) => [3, TABLE_FRAME, claimed, 9]))

  await host.packet(3, TABLE_FRAME, 7)
  for (const nobody of [0, 1, 5, 255]) {
    await host.packet(nobody, TABLE_FRAME, 8)
  }
  for (const guest of guests) {
    await guest.sync()
  }
  expect(third.packets).toEqual([[3, TABLE_FRAME, 7]])
  expect([...second.packets, ...fourth.packets]).toEqual([])

  // Nobody there: the packet is dropped, not kept for the next connection.
  await drop(fourth, 4, host)
  await host.packet(4, TABLE_FRAME, 9)
  const back = connect(code, cookies[3]!)
  expect((await back.sync()).you).toBe(4)
  expect(back.packets).toEqual([])
  expect(host.packets).toHaveLength(5)
})

test('one host connection carries the game of four, and a flood closes the connection', async () => {
  start()
  const { host, guests } = await playing(3)
  // Three times the peak measured for four people, in one burst.
  for (let count = 0; count < 150; count++) {
    host.ws.send(Uint8Array.of(2 + (count % 3), TABLE_FRAME, count))
  }
  await host.sync()
  for (const guest of guests) {
    await guest.sync()
    expect(guest.packets).toHaveLength(50)
  }
  for (let count = 0; count < 500; count++) {
    guests[0]!.ws.send(Uint8Array.of(2, TABLE_FRAME))
  }
  expect(await guests[0]!.ended()).toBe(1008)
  await until(async () => !(await host.seat(2)).connected)
})

test('rejects a message over the relay payload cap', async () => {
  start()
  const cookie = await browser()
  const host = connect(await create(cookie), cookie)
  await host.sync()
  host.ws.send(new Uint8Array(1024 * 1024 + 1))
  expect(await host.ended()).toBe(1006)
})

test('a reload gives a guest their own seat back, in the lobby and in a game', async () => {
  start()
  const { code, cookies, host, guests } = await seated(2)
  const second = connect(code, cookies[1]!)
  expect((await second.sync()).you).toBe(2)
  expect(await guests[0]!.ended()).toBe('elsewhere')
  expect(await host.seat(2)).toMatchObject({ link: 2, connected: true, deck: 'Guest 2' })
  await drop(second, 2, host)
  expect(await host.seat(2)).toMatchObject({ kind: 'person', ready: true, link: 2 })
  expect((await host.say({ type: 'start' })).stage).toBe('lobby')

  const page = newPage()
  const back = connect(code, cookies[1]!, { page })
  await back.sync()
  expect((await host.say({ type: 'start' })).stage).toBe('starting')
  // The same page again, before the relay noticed that its first connection was lost.
  const retried = connect(code, cookies[1]!, { page })
  expect(await retried.sync()).toMatchObject({ you: 2, stage: 'starting' })
  expect(await back.ended()).toBe(1000)
  expect(await host.seat(2)).toMatchObject({ link: 4, player: 2, connected: true })
  await host.packet(2, TABLE_FRAME, 1)
  await retried.sync()
  expect([back.packets, retried.packets]).toEqual([[], [[2, TABLE_FRAME, 1]]])
})

test('another browser never takes a seat by naming its person, and people share a browser', async () => {
  start()
  const { code, cookies, host } = await playing(2)
  const stranger = await browser()
  for (const as of [1, 2, 3]) {
    const spy = connect(code, stranger, { as, game: 1 })
    expect(await spy.ended()).toBe('started')
    expect([spy.events, spy.packets]).toEqual([[], []])
  }
  expect(await connect(code, cookies[1]!, { as: 2 }).ended()).toBe('started')
  const before = await host.sync()
  expect(before.seats.map(({ link }) => link)).toEqual([1, 1, 1, 0])

  await host.say({ type: 'stop', game: 1 }, { type: 'seat', seat: 4, to: 'open' })
  const roommate = connect(code, cookies[0]!, { as: 2 })
  expect((await roommate.sync()).you).toBe(4)
  await roommate.say({ type: 'close' }, { type: 'seat', seat: 3, to: 'closed' })
  expect(kinds(await host.sync())).toEqual(['person', 'person', 'person', 'person'])
})

test('leaving or removal in a game marks the seat until the game ends', async () => {
  start()
  const { code, cookies, host, guests } = await playing(3)
  const [second, third, fourth] = guests as [Page, Page, Page]
  second.ws.send(LEAVE)
  expect(await second.ended()).toBe('left')
  expect(await host.seat(2)).toMatchObject({ left: true, connected: false, player: 2 })
  expect(await connect(code, cookies[1]!).ended()).toBe('started')

  // Only somebody who is away can be removed from a game.
  await host.say({ type: 'remove', seat: 3 })
  expect(await host.seat(3)).toMatchObject({ left: false, connected: true })
  await drop(third, 3, host)
  await host.say({ type: 'remove', seat: 3 })
  expect(await host.seat(3)).toMatchObject({ left: true, player: 3 })
  expect(await connect(code, cookies[2]!).ended()).toBe('started')

  expect(kinds(await host.say({ type: 'finished', game: 1, winner: 4 }))).toEqual([
    'person',
    'open',
    'open',
    'person',
  ])
  await host.say({ type: 'remove', seat: 4 })
  expect(await fourth.ended()).toBe('removed')
  expect((await host.seat(4)).kind).toBe('open')
  // The link still works for them while a seat is open.
  expect((await connect(code, cookies[3]!).sync()).you).toBe(2)
})
