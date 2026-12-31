import { afterEach, expect, spyOn, test } from 'bun:test'
import { createHash } from 'node:crypto'
import {
  HOST_GRACE_MS,
  LOBBY_GRACE_MS,
  TABLE_CLOSE,
  TABLE_FRAME,
} from '../../contract/table-wire.ts'
import { Logger } from '../../platform/log.ts'
import { relayClock, type RelayClock } from '../test/relay-clock.ts'
import {
  CLOSE,
  connect,
  create,
  browser,
  drop,
  pass,
  playing,
  post,
  relay,
  seated,
  start,
  stop,
} from '../test/table-pages.ts'

let clock: RelayClock | undefined

afterEach(() => {
  stop()
  clock?.restore()
  clock = undefined
})

test('a second page of the host is refused, and a reloaded one ends the game', async () => {
  start()
  const { code, cookies, host, guests } = await playing(1)
  expect(await connect(code, cookies[0]!, { game: 1 }).ended()).toBe('hosting')
  await drop(host, 1, guests[0]!)
  // Knowing the game's number is not enough: the engine was in the page that is gone.
  const reloaded = connect(code, cookies[0]!, { game: 1 })
  expect(await reloaded.sync()).toMatchObject({
    you: 1,
    stage: 'lobby',
    last: { how: 'host-reloaded', game: 1 },
  })
  expect(await guests[0]!.sync()).toMatchObject({ stage: 'lobby' })
})

test('a host page back within the minute keeps the game; a minute away closes the table', async () => {
  clock = relayClock()
  start()
  const { code, cookies, host, hostPage, guests } = await playing(1)
  const guest = guests[0]!
  await pass(clock, 5 * HOST_GRACE_MS, host, guest)

  await drop(host, 1, guest)
  await pass(clock, HOST_GRACE_MS - 1, guest)
  const back = connect(code, cookies[0]!, { page: hostPage, game: 1 })
  expect(await back.sync()).toMatchObject({ stage: 'playing', game: 1 })
  expect(await back.seat(1)).toMatchObject({ link: 2, connected: true, player: 1 })
  await pass(clock, HOST_GRACE_MS, back, guest)
  await guest.packet(0, TABLE_FRAME, 5)
  await back.sync()
  expect(back.packets).toEqual([[2, TABLE_FRAME, 5]])

  await drop(back, 1, guest)
  await pass(clock, HOST_GRACE_MS - 1, guest)
  expect((await guest.sync()).stage).toBe('playing')
  clock.advance(1)
  expect(await guest.ended()).toBe('hostLeft')
  expect(await connect(code, cookies[1]!).ended()).toBe('gone')

  // A table whose host never connects goes the same way.
  const unused = await create(cookies[1]!)
  clock.advance(HOST_GRACE_MS)
  expect(await connect(unused, cookies[1]!).ended()).toBe('gone')
})

test('before and between games the host has ten minutes to come back', async () => {
  clock = relayClock()
  start()
  const { code, cookies, host, hostPage, guests } = await seated(1)
  const guest = guests[0]!
  await drop(host, 1, guest)
  expect(await guest.sync()).toMatchObject({ stage: 'lobby', hostGraceMs: LOBBY_GRACE_MS })
  await pass(clock, LOBBY_GRACE_MS - 1, guest)

  const back = connect(code, cookies[0]!, { page: hostPage })
  await back.say({ type: 'start' }, { type: 'started', game: 1 })
  await back.say({ type: 'finished', game: 1, winner: 2 })
  await drop(back, 1, guest)
  await pass(clock, LOBBY_GRACE_MS - 1, guest)
  expect(await guest.sync()).toMatchObject({ stage: 'lobby', game: 1 })
  clock.advance(1)
  expect(await guest.ended()).toBe('hostLeft')
})

test('a stop for no running game changes nothing and is answered, for host and guest', async () => {
  start()
  const { host, guests } = await playing(1)
  for (const page of [host, guests[0]!]) {
    const before = await page.sync()
    const { length } = page.texts
    expect(await page.say({ type: 'stop', game: 0xffffffff })).toEqual(before)
    expect(page.texts).toHaveLength(length + 1)
  }
})

test('a silent connection is dropped after two unanswered pings', async () => {
  clock = relayClock()
  start()
  const { host, guests } = await seated(1)
  // Time jumps, so no answer can reach the relay in between.
  clock.advance(HOST_GRACE_MS)
  expect(await guests[0]!.ended()).toBe(1006)
  expect(await host.ended()).toBe(1006)
})

test('closing, an unknown table, another version and a restart each say so', async () => {
  start()
  const { code, cookies, host, guests } = await seated(2)
  for (const [name, value] of [
    ['v', 2],
    ['page', 'x'],
    ['as', 10],
  ] as const) {
    expect(await connect(code, cookies[1]!, { [name]: value }).ended()).toBe('protocol')
  }
  expect(await connect('0'.repeat(32), cookies[1]!).ended()).toBe('gone')
  for (const [index, unreadable] of ['{"type":"dance"}', '{', Uint8Array.of(1)].entries()) {
    const page = index === 0 ? guests[0]! : connect(code, cookies[1]!)
    await page.sync()
    page.ws.send(unreadable)
    expect(await page.ended()).toBe('protocol')
    expect(await host.seat(2)).toMatchObject({ kind: 'person', connected: false })
  }
  host.ws.send(CLOSE)
  expect(await host.ended()).toBe('left')
  expect(await guests[1]!.ended()).toBe('hostLeft')
  expect(await connect(code, cookies[2]!).ended()).toBe('gone')

  const next = connect(await create(cookies[0]!), cookies[0]!)
  await next.sync()
  relay.stop()
  expect((await next.closed).code).toBe(TABLE_CLOSE.restart)
})

test('at most 64 tables are open', async () => {
  start()
  let time = performance.now()
  const clock = spyOn(performance, 'now').mockImplementation(() => time)
  for (let table = 0; table < 64; table++) {
    time += 3000
    await create(await browser())
  }
  const refused = await post(await browser(), { format: 'commander', name: 'Ann' })
  clock.mockRestore()
  expect(refused.status).toBe(503)
})

test('the log says when each game starts and ends, and what is open then', async () => {
  start()
  using info = spyOn(Logger.prototype, 'info').mockImplementation(() => {})
  await seated(1)
  const { host, guests } = await playing(2)
  const again = async () => {
    for (const guest of guests) {
      await guest.say({ type: 'ready', ready: true })
    }
    await host.say({ type: 'start' })
  }
  await host.say({ type: 'finished', game: 1, winner: 2 })
  await again()
  await host.say({ type: 'started', game: 2 }, { type: 'failed', game: 2, player: null })
  await again()
  await host.say({ type: 'failed', game: 3, player: null })
  await again()
  host.ws.send(CLOSE)
  await host.closed
  const table = expect.stringMatching(/^[0-9a-f]{8}$/)
  const said = { table, hostDevice: 'unknown', guestDevices: 'unknown,unknown' }
  const everybody = { ...said, open: 2, connected: 5 }
  expect(info.mock.calls.filter(([message]) => message.startsWith('Table game'))).toEqual([
    ['Table game started', { ...everybody, game: 1, how: undefined, inGame: 1 }],
    ['Table game ended', { ...everybody, game: 1, how: 'won', inGame: 0 }],
    ['Table game started', { ...everybody, game: 2, how: undefined, inGame: 1 }],
    ['Table game ended', { ...everybody, game: 2, how: 'broke', inGame: 0 }],
    ['Table game started', { ...everybody, game: 3, how: undefined, inGame: 1 }],
    ['Table game ended', { ...everybody, game: 3, how: 'failed', inGame: 0 }],
    ['Table game started', { ...everybody, game: 4, how: undefined, inGame: 1 }],
    [
      'Table game ended',
      { ...said, open: 1, connected: 2, game: 4, how: 'host-closed', inGame: 0 },
    ],
  ])
})

test('the log says what kind of device each person came with, once each', async () => {
  start()
  using info = spyOn(Logger.prototype, 'info').mockImplementation(() => {})
  const cookies = await Promise.all([browser(), browser(), browser()])
  const code = await create(cookies[0]!)
  const host = connect(code, cookies[0]!, { device: 'phone' })
  await host.sync()
  await connect(code, cookies[1]!, { device: 'tablet' }).sync()
  await connect(code, cookies[1]!, { device: 'tablet' }).sync()
  // Anything but the three classes is not kept.
  await connect(code, cookies[2]!, { device: 'iPhone 17' }).sync()
  host.ws.send(CLOSE)
  await host.closed
  expect(info.mock.calls).toContainEqual([
    'Table closed',
    expect.objectContaining({ guests: 2, hostDevice: 'phone', guestDevices: 'tablet,unknown' }),
  ])
})

test('the log has one line per table without codes, names, lists, cookies or addresses', async () => {
  start()
  using info = spyOn(Logger.prototype, 'info').mockImplementation(() => {})
  const { code, cookies, host, guests } = await playing(2)
  await host.packet(2, TABLE_FRAME)
  await drop(guests[0]!, 2, host)
  await connect(code, cookies[1]!).sync()
  host.ws.send(CLOSE)
  await host.closed
  const lines = info.mock.calls.filter(([message]) => message.startsWith('Table'))
  expect(lines.filter(([message]) => !message.startsWith('Table game'))).toEqual([
    [
      'Table closed',
      {
        table: expect.stringMatching(/^[0-9a-f]{8}$/),
        reason: 'host-closed',
        pod: false,
        host: createHash('sha256').update(cookies[0]!.split('=')[1]!).digest('hex').slice(0, 12),
        hostAccount: undefined,
        format: 'commander',
        stage: 'playing',
        games: 1,
        guests: 2,
        hostDevice: 'unknown',
        guestDevices: 'unknown,unknown',
        rejoins: 1,
        durationS: 0,
        messages: 10,
        bytes: expect.any(Number),
        open: 0,
      },
    ],
  ])
  const text = JSON.stringify(lines)
  for (const secret of [code, 'Ann', 'Player', 'Secret', 'Host', '127.0.0.1']) {
    expect(text).not.toContain(secret)
  }
  for (const cookie of cookies) {
    expect(text).not.toContain(cookie.split('=')[1]!)
  }
})
