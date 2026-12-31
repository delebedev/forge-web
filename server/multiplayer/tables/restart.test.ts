import { afterEach, expect, spyOn, test } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  HOST_GRACE_MS,
  LOBBY_GRACE_MS,
  TABLE_CLOSE,
  TABLE_FRAME,
  TABLE_SOCKET,
} from '../../contract/table-wire.ts'
import { HANDOVER_MS } from '../handover.ts'
import { Logger } from '../../platform/log.ts'
import * as disk from '../handover-file.ts'
import { relayClock, type RelayClock } from '../test/relay-clock.ts'
import {
  browser,
  connect,
  post,
  drop,
  newPage,
  pass,
  playing,
  relay,
  seated,
  server,
  start,
  stop,
} from '../test/table-pages.ts'

let clock: RelayClock | undefined

afterEach(() => {
  stop()
  clock?.restore()
  clock = undefined
})

const newFile = () => join(mkdtempSync(join(tmpdir(), 'forge-web-tables-')), 'tables.json')

/** Stops the server with its tables in `file`. */
function save() {
  relay.stop()
  void server.stop()
}

test('a planned restart keeps the seats, and the game goes on when everybody is back', async () => {
  const file = newFile()
  start(file)
  const { code, cookies, host, hostPage, guests } = await playing(2)
  const before = await host.sync()
  // This guest's page connected twice, so the number must not start again.
  await drop(guests[1]!, 3, host)
  const page = newPage()
  const again = connect(code, cookies[2]!, { page })
  await again.sync()

  save()
  for (const lost of [host, guests[0]!, again]) {
    expect(await lost.ended()).toBe(1012)
  }
  expect(statSync(file).mode & 0o777).toBe(0o600)

  start(file)
  expect(existsSync(file)).toBe(false)
  // A guest is back first and waits for the host.
  const guest = connect(code, cookies[2]!, { page })
  expect(await guest.sync()).toMatchObject({ you: 3, stage: 'playing', game: 1 })
  expect(await guest.seat(1)).toMatchObject({ connected: false })
  const back = connect(code, cookies[0]!, { page: hostPage, game: 1 })
  const after = await back.sync()
  expect(after).toMatchObject({ you: 1, stage: 'playing', game: 1, last: null })
  expect(after.seats.map(({ name, deck, player }) => ({ name, deck, player }))).toEqual(
    before.seats.map(({ name, deck, player }) => ({ name, deck, player })),
  )
  expect(after.seats.map(({ link }) => link)).toEqual([2, 1, 3, 0])
  await guest.packet(0, TABLE_FRAME, 5)
  await back.sync()
  expect(back.packets).toEqual([[3, TABLE_FRAME, 5]])
})

test('a stopping server opens no table and calls none gone', async () => {
  const file = newFile()
  start(file)
  const { code, cookies } = await seated(1)
  relay.stop()
  const saved = readFileSync(file, 'utf8')
  expect((await post(await browser(), { format: 'commander', name: 'Dan' })).status).toBe(503)
  expect(await connect(code, cookies[1]!).ended()).toBeNumber()
  relay.stop()
  expect(readFileSync(file, 'utf8')).toBe(saved)
})

/** What a page is told about an unknown code: 503 is `try again`. */
const unknown = async (code = '0'.repeat(32)) =>
  (await server.request(`${TABLE_SOCKET}${code}`)).status

/** A server that has run for a while. */
function startLongAgo(file: string) {
  clock = relayClock()
  start(file)
  clock.advance(HANDOVER_MS)
}

/** Starts a server beside the running one, and returns how to stop that one. */
function startBeside(file: string) {
  const [old, oldServer] = [relay, server]
  start(file)
  return () => {
    old.stop()
    void oldServer.stop()
  }
}

test('a new server takes the tables over from a running one, beside its own', async () => {
  const file = newFile()
  startLongAgo(file)
  const { code, cookies, host, hostPage } = await playing(2)
  const stopOld = startBeside(file)
  // The table is still on the old server, so its page has to try again.
  expect(await unknown(code)).toBe(503)
  const meanwhile = await seated(1)
  expect(await host.sync()).toMatchObject({ stage: 'playing' })

  stopOld()
  expect(await host.ended()).toBe(1012)
  await relay.waitForHandover()
  expect(existsSync(file)).toBe(false)
  const back = connect(code, cookies[0]!, { page: hostPage, game: 1 })
  expect(await back.sync()).toMatchObject({ you: 1, stage: 'playing', game: 1, last: null })
  expect(await meanwhile.host.sync()).toMatchObject({ stage: 'lobby' })
  expect(await connect('0'.repeat(32), cookies[0]!).ended()).toBe('gone')
})

test('a server that runs on takes back the tables of a newer one that stops', async () => {
  const file = newFile()
  startLongAgo(file)
  const stopOld = startBeside(file)
  const { code, cookies } = await seated(1)
  save()
  while (existsSync(file)) {
    await Bun.sleep(10)
  }
  stopOld()
  start(file)
  expect(await connect(code, cookies[1]!).sync()).toMatchObject({ stage: 'lobby' })
})

test('a server that stops never replaces the file of another one', async () => {
  const file = newFile()
  startLongAgo(file)
  const first = await seated(1)
  const stopOld = startBeside(file)
  const second = await seated(1)
  // The old server publishes its file just before the new one tries to publish.
  const { saveTables } = disk
  using _publish = spyOn(disk, 'saveTables').mockImplementationOnce((...args) => {
    stopOld()
    return saveTables(...args)
  })
  save()
  const saved = JSON.parse(readFileSync(file, 'utf8')) as { tables: unknown[] }
  expect(saved.tables.length).toBe(2)
  start(file)
  for (const { code, cookies } of [first, second]) {
    expect(await connect(code, cookies[1]!).sync()).toMatchObject({ stage: 'lobby' })
  }
})

test('a server without tables also says that it is done', async () => {
  const file = newFile()
  startLongAgo(file)
  const cookie = await browser()
  const stopOld = startBeside(file)
  expect(await unknown()).toBe(503)
  stopOld()
  await relay.waitForHandover()
  expect(await connect('0'.repeat(32), cookie).ended()).toBe('gone')
})

test('a server waits one minute for another one to stop', async () => {
  clock = relayClock()
  start(newFile())
  const cookie = await browser()
  clock.advance(HANDOVER_MS - 1)
  expect(await unknown()).toBe(503)
  clock.advance(1)
  expect(await connect('0'.repeat(32), cookie).ended()).toBe('gone')
})

test('a new server that stops first leaves its tables without ending those of the old one', async () => {
  const file = newFile()
  startLongAgo(file)
  const old = await seated(1)
  const stopOld = startBeside(file)
  const early = await seated(1)
  save()

  start(file)
  expect(await connect(early.code, early.cookies[1]!).sync()).toMatchObject({ stage: 'lobby' })
  expect(await unknown(old.code)).toBe(503)
  // Stops before the next server looks again: both sets of tables go into its file.
  stopOld()
  save()
  start(file)
  for (const { code, cookies } of [old, early]) {
    expect(await connect(code, cookies[1]!).sync()).toMatchObject({ stage: 'lobby' })
  }
})

test('after a restart the next game deals the saved decks', async () => {
  const file = newFile()
  start(file)
  const { code, cookies, host, hostPage } = await playing(1)
  await host.say({ type: 'finished', game: 1, winner: 2 })
  save()
  start(file)
  const guest = connect(code, cookies[1]!)
  await guest.say({ type: 'ready', ready: true })
  const back = connect(code, cookies[0]!, { page: hostPage, game: 1 })
  expect(await back.sync()).toMatchObject({ stage: 'lobby', last: { how: 'won', game: 1 } })
  expect(await back.say({ type: 'start' })).toMatchObject({ stage: 'starting', game: 2 })
  expect(back.events.find(({ type }) => type === 'deal')).toMatchObject({
    game: 2,
    players: [{ deck: { list: '1 Secret of Host' } }, { deck: { list: '1 Secret of Guest 2' } }],
  })
})

test('after a restart the host has two minutes to come back', async () => {
  clock = relayClock()
  const file = newFile()
  start(file)
  const { code, cookies } = await playing(1)
  save()
  start(file)
  clock.advance(2 * HOST_GRACE_MS - 1)
  const guest = connect(code, cookies[1]!)
  expect(await guest.sync()).toMatchObject({ stage: 'playing', hostGraceMs: 2 * HOST_GRACE_MS })
  clock.advance(1)
  expect(await guest.ended()).toBe('hostLeft')
})

test('a restart does not shorten the wait for the host of a lobby', async () => {
  clock = relayClock()
  const file = newFile()
  start(file)
  const { code, cookies } = await seated(1)
  save()
  start(file)
  const guest = connect(code, cookies[1]!)
  expect(await guest.sync()).toMatchObject({ stage: 'lobby', hostGraceMs: LOBBY_GRACE_MS })
  await pass(clock, LOBBY_GRACE_MS - 1, guest)
  clock.advance(1)
  expect(await guest.ended()).toBe('hostLeft')
})

test('a file that is too old, damaged or from a newer server is dropped', async () => {
  const file = newFile()
  start(file)
  const { code, cookies } = await seated(1)
  save()
  const content = readFileSync(file, 'utf8')
  const saved = JSON.parse(content) as { savedAt: number; tables: object[] }
  using warn = spyOn(Logger.prototype, 'warn').mockImplementation(() => {})
  for (const [text, reason] of [
    [JSON.stringify({ ...saved, savedAt: Date.now() - disk.TABLE_FILE_MAX_AGE_MS - 1 }), 'too-old'],
    [content.slice(0, -20), 'not-understood'],
    [JSON.stringify({ ...saved, tables: [{ ...saved.tables[0], seats: [] }] }), 'not-understood'],
    [JSON.stringify({ ...saved, version: 2 }), 'not-understood'],
  ] as const) {
    writeFileSync(file, text)
    start(file)
    expect(existsSync(file)).toBe(false)
    // An old file says nothing about a server that may still run.
    if (reason === 'too-old') {
      expect(await unknown(code)).toBe(503)
    } else {
      expect(await connect(code, cookies[0]!).ended()).toBe('gone')
    }
    stop()
    expect(warn.mock.calls).toEqual([['Saved tables ignored', { reason }]])
    warn.mockClear()
  }
  // The same file unchanged is still good.
  writeFileSync(file, content)
  start(file)
  expect(await connect(code, cookies[0]!).sync()).toMatchObject({ you: 1, stage: 'lobby' })
})

test('tables that cannot be saved end, and nothing about them is logged', async () => {
  using error = spyOn(Logger.prototype, 'error').mockImplementation(() => {})
  start(join(newFile(), 'no-such-directory', 'tables.json'))
  const { host } = await seated(1)
  save()
  expect((await host.closed).code).toBe(TABLE_CLOSE.restart)
  expect(error.mock.calls).toEqual([['Tables not saved', { error: 'ENOENT' }]])
})
