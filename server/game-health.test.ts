import { afterEach, beforeEach, expect, spyOn, test } from 'bun:test'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MAX_HEALTH_BYTES, freeMemoryMb, gameHealthRoutes, logServerState } from './game-health.ts'
import { serveRoutes } from './platform/http.ts'
import { Logger } from './platform/log.ts'
import { InMemoryRateLimiter } from './platform/rate-limit.ts'
import { testServer } from './test/test-support.ts'

const PAGE = {
  page_release: 'abcdef1',
  browser: 'Safari',
  browser_version: '18',
  os: 'iOS',
  device: 'mobile',
  game_type: 'commander',
}
const READY = { event: 'game.ready', ...PAGE, load_ms: 4200 }
const FAILED = {
  event: 'game.failed',
  ...PAGE,
  phase: 'play',
  reason: 'runtime',
  saved: true,
  first_in_tab: false,
  match_id: 'browser-01234567-89ab-cdef-0123-456789abcdef',
  device_id: '01234567-89ab-4def-8123-456789abcdef',
}
const ENDED = { event: 'game.ended', ...PAGE, result: 'conceded', turn: 9, max_wait_ms: 1500 }

let info: ReturnType<typeof spyOn<Logger, 'info'>>
let stop: () => void
beforeEach(() => {
  info = spyOn(Logger.prototype, 'info').mockImplementation(() => {})
})
afterEach(() => {
  info.mockRestore()
  stop?.()
})

function serve(limiter?: InMemoryRateLimiter) {
  const { routes, fetch: fallback } = serveRoutes(
    gameHealthRoutes(() => null, limiter),
    {
      release: 'abcdef1',
      trustProxyHeaders: false,
      playerOf: () => null,
    },
  )
  const server = Bun.serve({ hostname: '127.0.0.1', port: 0, routes, fetch: fallback })
  stop = () => void server.stop(true)
  return async (body: unknown) => {
    const response = await fetch(`http://127.0.0.1:${server.port}/api/game-health`, {
      method: 'POST',
      body: typeof body === 'string' ? body : JSON.stringify(body),
    })
    return response.status
  }
}

test('each message is one INFO line with its own fields', async () => {
  const server = testServer()
  stop = server.stop
  info.mockClear()
  const { game_type: _type, ...browser } = PAGE
  const deck = { ...browser, event: 'deck.import', result: 'broke', reason: 'checker_failed' }
  const unsupported = { ...browser, event: 'browser.unsupported', capability: 'wasm-gc' }
  for (const message of [READY, FAILED, ENDED, deck, unsupported]) {
    expect((await server.post('/api/game-health', message)).status).toBe(204)
  }
  expect(info.mock.calls).toEqual([
    ['Game ready', READY],
    ['Game failed', FAILED],
    ['Game ended', ENDED],
    ['Deck import', deck],
    ['Browser unsupported', unsupported],
  ])
})

test('a failure from a page of an older release, which names no browser, is still written', async () => {
  const { device_id: _device, ...older } = FAILED
  expect(await serve()(older)).toBe(204)
  expect(info).toHaveBeenCalledWith('Game failed', older)
})

test('only a broken game names the account, and only one that is signed in', async () => {
  const server = testServer()
  stop = server.stop
  const { cookie, playerId } = await server.signIn()
  const logged = async (message: object, headers = {}) => {
    info.mockClear()
    expect((await server.post('/api/game-health', message, headers)).status).toBe(204)
    return info.mock.calls[0]?.[1]
  }
  expect(await logged(FAILED, { Cookie: cookie })).toEqual({ ...FAILED, account_id: playerId })
  expect(await logged(FAILED)).toEqual(FAILED)
  expect(await logged(READY, { Cookie: cookie })).toEqual(READY)
  const refused = { ...FAILED, phase: 'start', reason: 'stale-release' }
  expect(await logged(refused, { Cookie: cookie })).toEqual(refused)

  server.services.db.run("UPDATE web_players SET email = 'guest-1@guest.local'")
  expect(await logged(FAILED, { Cookie: cookie })).toEqual(FAILED)
})

test('an unknown field or value, a missing field or an oversized body writes no line', async () => {
  const post = serve()
  const { load_ms: _loadMs, ...incomplete } = READY
  for (const body of [
    { ...READY, account_id: 'p1' },
    { ...READY, match_id: FAILED.match_id },
    { ...READY, device_id: FAILED.device_id },
    { ...FAILED, account_id: 'p1' },
    { ...FAILED, device_id: 'p1' },
    { ...READY, event: 'game.left' },
    { ...READY, browser: 'Netscape' },
    { ...READY, browser_version: '18" event="x' },
    { ...READY, page_release: 'abcdef1\nforged' },
    { ...READY, load_ms: -1 },
    { ...READY, load_ms: '4200' },
    { ...FAILED, reason: 'TypeError: x is undefined' },
    { ...FAILED, match_id: 'web-1' },
    { ...ENDED, turn: 1.5 },
    { ...ENDED, result: 'left' },
    incomplete,
    [READY],
    'not json',
    '',
  ]) {
    expect([body, await post(body)]).toEqual([body, 400])
  }
  expect(await post(JSON.stringify(READY) + ' '.repeat(MAX_HEALTH_BYTES))).toBe(413)
  expect(info).not.toHaveBeenCalled()
})

test('a runtime fault can log a known exception and command, but never free text', async () => {
  const post = serve()
  const runtime = {
    ...FAILED,
    runtime_operation: 'start',
    error_class: 'RuntimeError',
    error_message: 'null pointer dereference',
  }
  expect(await post(runtime)).toBe(204)
  expect(info).toHaveBeenCalledWith('Game failed', runtime)
  for (const message of [
    { ...runtime, reason: 'host' },
    { ...runtime, error_class: 'PrivateDeckError' },
    { ...runtime, error_message: 'name="someone" deck="private"\nextra line' },
  ]) {
    expect(await post(message)).toBe(400)
  }
  expect(info).toHaveBeenCalledTimes(1)
})

test('one address is limited per hour', async () => {
  let now = 0
  const post = serve(new InMemoryRateLimiter(() => now))
  for (let i = 0; i < 240; i++) {
    await post(READY)
  }
  expect(await post(READY)).toBe(429)
  expect(info).toHaveBeenCalledTimes(240)
  now += 60 * 60 * 1000
  expect(await post(READY)).toBe(204)
})

test('the state line has the free disk and what the host can still give out', () => {
  const directory = mkdtempSync(join(tmpdir(), 'forge-web-state-'))
  const meminfo = join(directory, 'meminfo')
  writeFileSync(meminfo, 'MemTotal:  7915012 kB\nMemFree:  1258640 kB\nMemAvailable:  6416196 kB\n')
  logServerState(directory, () => ({ week: 7, weekBefore: 5 }), meminfo)
  expect(info).toHaveBeenCalledWith('Server state', {
    event: 'server.state',
    disk_free_mb: expect.any(Number),
    memory_free_mb: 6265,
    new_accounts_week: 7,
    new_accounts_week_before: 5,
  })
  const locked = () => {
    throw new Error('database is locked')
  }
  logServerState(directory, locked, meminfo)
  expect(info).toHaveBeenLastCalledWith('Server state', {
    event: 'server.state',
    disk_free_mb: expect.any(Number),
    memory_free_mb: 6265,
  })
  expect(freeMemoryMb(join(directory, 'absent'))).toBeUndefined()
})
