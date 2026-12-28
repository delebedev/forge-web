import { afterEach, expect, spyOn, test } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { HOST_GRACE_MS, TABLE_CLOSE, TABLE_FRAME } from './contract/table-wire.ts'
import { Logger } from './platform/log.ts'
import { TABLE_FILE_MAX_AGE_MS } from './table-file.ts'
import { relayClock, type RelayClock } from './test/relay-clock.ts'
import {
  browser,
  connect,
  post,
  deck,
  drop,
  newPage,
  playing,
  relay,
  seated,
  server,
  start,
  stop,
} from './test/table-pages.ts'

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
  expect(await guest.sync()).toMatchObject({ stage: 'playing' })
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
    [JSON.stringify({ ...saved, savedAt: Date.now() - TABLE_FILE_MAX_AGE_MS - 1 }), 'too-old'],
    [content.slice(0, -20), 'not-understood'],
    [JSON.stringify({ ...saved, tables: [{ ...saved.tables[0], seats: [] }] }), 'not-understood'],
    [JSON.stringify({ ...saved, version: 2 }), 'not-understood'],
  ] as const) {
    writeFileSync(file, text)
    start(file)
    expect(existsSync(file)).toBe(false)
    expect(await connect(code, cookies[0]!).ended()).toBe('gone')
    stop()
    expect(warn.mock.calls).toEqual([['Saved tables ignored', { reason }]])
    warn.mockClear()
  }
  // The same file unchanged is still good.
  writeFileSync(file, content)
  start(file)
  expect(await connect(code, cookies[0]!).sync()).toMatchObject({ you: 1, stage: 'lobby' })
})

test('a duel from a draft pod ends with its pod', async () => {
  const file = newFile()
  start(file)
  const { cookies } = await seated(1)
  const [host, guest] = cookies.map((cookie, index) => ({
    browserId: cookie.split('=')[1]!,
    name: `Player ${index}`,
    deck: deck('Pod'),
  }))
  const { code } = relay.tables.reserveDraftDuel(host!, guest!, () => {})!
  const page = connect(code, cookies[0]!)
  await page.sync()
  save()
  expect(await page.ended()).toBe('restart')
  expect(readFileSync(file, 'utf8')).not.toContain(code)
})

test('tables that cannot be saved end, and nothing about them is logged', async () => {
  using error = spyOn(Logger.prototype, 'error').mockImplementation(() => {})
  start(join(newFile(), 'no-such-directory', 'tables.json'))
  const { host } = await seated(1)
  save()
  expect((await host.closed).code).toBe(TABLE_CLOSE.restart)
  expect(error.mock.calls).toEqual([['Tables not saved', { error: 'ENOENT' }]])
})
