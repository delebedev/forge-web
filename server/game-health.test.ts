import { afterEach, beforeEach, expect, spyOn, test } from 'bun:test'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { GATES, type Gate } from './contract/feature-gates.ts'
import {
  HEALTH_GLOBAL,
  HEALTH_PER_ADDRESS,
  MAX_HEALTH_BYTES,
  freeMemoryMb,
  gameHealthRoutes,
  logServerState,
} from './game-health.ts'
import { MAX_HEALTH_MS } from './contract/game-health.ts'
import { PlayerCounts } from './player-counts.ts'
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
const SLOW = {
  event: 'game.slow',
  ...PAGE,
  turn: 9,
  hidden: false,
  match_id: FAILED.match_id,
}
const { game_type: _type, ...BROWSER } = PAGE
const PAIR = {
  event: 'nearby.pair',
  ...BROWSER,
  elapsed_ms: 9000,
  role: 'guest',
  purpose: 'join',
  scanned: true,
  result: 'timeout',
}
const ENDED = { event: 'game.ended', ...PAGE, result: 'conceded', turn: 9, max_wait_ms: 1500 }
const CATALOG_TIMEOUT = {
  ...BROWSER,
  event: 'game.catalog-timeout',
  role: 'host',
  lookup_phase: 'started',
  heartbeat: 'responsive',
  play: 'advanced',
}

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
    gameHealthRoutes(() => null, undefined, limiter),
    {
      release: 'abcdef1',
      trustProxyHeaders: false,
      playerOf: () => null,
    },
  )
  const server = Bun.serve({ hostname: '127.0.0.1', port: 0, routes, fetch: fallback })
  stop = () => void server.stop(true)
  return async (body: unknown, path = '/api/game-health') => {
    const response = await fetch(`http://127.0.0.1:${server.port}${path}`, {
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
  const deck = { ...BROWSER, event: 'deck.import', result: 'broke', reason: 'checker_failed' }
  const unsupported = { ...BROWSER, event: 'browser.unsupported', capability: 'wasm-gc' }
  const vanished = { ...PAGE, event: 'game.vanished' }
  for (const message of [READY, FAILED, ENDED, SLOW, vanished, deck, unsupported, PAIR]) {
    expect((await server.post('/api/game-health', message)).status).toBe(204)
  }
  expect(info.mock.calls).toEqual([
    ['Game ready', READY],
    ['Game failed', FAILED],
    ['Game ended', ENDED],
    ['Game slow', SLOW],
    ['Game vanished', vanished],
    ['Deck import', deck],
    ['Browser unsupported', unsupported],
    ['Nearby pairing', PAIR],
  ])
})

test('a failure from a page of an older release, which names no browser, is still written', async () => {
  const { device_id: _device, ...older } = FAILED
  expect(await serve()(older)).toBe(204)
  expect(info).toHaveBeenCalledWith('Game failed', older)
})

test('a failed seat wait logs only a bounded reason, when present', async () => {
  const post = serve()
  const seat = {
    ...BROWSER,
    event: 'nearby.seat',
    elapsed_ms: 1000,
    purpose: 'join',
    result: 'failed',
  }
  const messages = [seat, { ...seat, reason: 'full' }, { ...seat, reason: 'hostUnavailable' }]
  for (const message of messages) {
    expect(await post(message)).toBe(204)
  }
  for (const message of [
    { ...seat, reason: 'anything from a close message' },
    { ...seat, reason: 'left' },
    { ...seat, result: 'seated', reason: 'full' },
    { ...seat, result: 'left', reason: 'full' },
  ]) {
    expect(await post(message)).toBe(400)
  }
  expect(info.mock.calls).toEqual(messages.map((message) => ['Nearby seat', message]))
})

test('a game names its feature gates; one the server does not know is dropped, not the message', async () => {
  const gates: Record<string, Gate> = GATES
  gates['example'] = { owner: 'somebody', removeBy: '2027-01-31' }
  try {
    const post = serve()
    const vanished = { ...PAGE, event: 'game.vanished' }
    for (const message of [READY, FAILED, ENDED, SLOW, vanished]) {
      expect(await post({ ...message, gates: { example: 'on', gone: 'off' } })).toBe(204)
      expect(info.mock.lastCall?.[1]).toEqual({ ...message, gate_example: 'on' })
      for (const unknown of [{ gone: 'on' }, { example: 'p1' }, {}, 'on']) {
        expect(await post({ ...message, gates: unknown })).toBe(204)
        expect(info.mock.lastCall?.[1]).toEqual(message)
      }
    }
  } finally {
    delete gates['example']
  }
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
  expect(await logged(CATALOG_TIMEOUT, { Cookie: cookie })).toEqual(CATALOG_TIMEOUT)
  const refused = { ...FAILED, phase: 'start', reason: 'stale-release' }
  expect(await logged(refused, { Cookie: cookie })).toEqual(refused)

  server.services.db.run("UPDATE web_players SET email = 'guest-1@guest.local'")
  expect(await logged(FAILED, { Cookie: cookie })).toEqual(FAILED)
})

test('a catalog timeout accepts only anonymous, bounded fields', async () => {
  const post = serve()
  expect(await post(CATALOG_TIMEOUT)).toBe(204)
  for (const extra of [
    { lookup_phase: 'waiting for card' },
    { card: 7 },
    { match_id: FAILED.match_id },
  ]) {
    expect(await post({ ...CATALOG_TIMEOUT, ...extra })).toBe(400)
  }
  expect(info.mock.calls).toEqual([['Card lookup timed out', CATALOG_TIMEOUT]])
})

test('an unknown field or value, a missing field or an oversized body writes no line', async () => {
  const post = serve()
  const { load_ms: _loadMs, ...incomplete } = READY
  for (const body of [
    { ...READY, account_id: 'p1' },
    { ...READY, match_id: FAILED.match_id },
    { ...READY, engine: 'warm' },
    { ...SLOW, device_id: FAILED.device_id },
    { ...SLOW, hidden: 'yes' },
    { ...FAILED, account_id: 'p1' },
    { ...FAILED, device_id: 'p1' },
    { ...READY, event: 'game.left' },
    { ...READY, route: '10.0.0.4' },
    ...['invite', 'sdp', 'device_id', 'match_id'].map((field) => ({ ...PAIR, [field]: 'x' })),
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

test('a ready game counts its player, and its line never says who', async () => {
  const players = new PlayerCounts(':memory:')
  const server = testServer({ players })
  stop = server.stop
  const { cookie } = await server.signIn()
  info.mockClear()
  const { device_id } = FAILED
  const other = '11234567-89ab-4def-8123-456789abcdef'
  await server.post('/api/game-health', { ...READY, device_id })
  await server.post('/api/game-health', { ...READY, device_id })
  await server.post('/api/game-health', { ...READY, device_id: other })
  await server.post('/api/game-health', READY)
  await server.post('/api/game-health', { ...READY, device_id }, { Cookie: cookie })
  expect(info.mock.calls).toEqual(Array(5).fill(['Game ready', READY]))
  expect(players.counts().day).toEqual({ registered: 1, guest: 2 })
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
  const players = () => ({
    hour: { registered: 3, guest: 4 },
    day: { registered: 30, guest: 40 },
    lastHour: { registered: 5, guest: 6 },
    lastDay: { registered: 50, guest: 60 },
  })
  logServerState(directory, { newAccounts: () => ({ week: 7, weekBefore: 5 }), players }, meminfo)
  expect(info).toHaveBeenCalledWith('Server state', {
    event: 'server.state',
    disk_free_mb: expect.any(Number),
    memory_free_mb: 6265,
    new_accounts_week: 7,
    new_accounts_week_before: 5,
    players_hour_registered: 3,
    players_hour_guest: 4,
    players_day_registered: 30,
    players_day_guest: 40,
    players_last_hour_registered: 5,
    players_last_hour_guest: 6,
    players_last_day_registered: 50,
    players_last_day_guest: 60,
  })
  const locked = () => {
    throw new Error('database is locked')
  }
  logServerState(directory, { newAccounts: locked, players: locked }, meminfo)
  expect(info).toHaveBeenLastCalledWith('Server state', {
    event: 'server.state',
    disk_free_mb: expect.any(Number),
    memory_free_mb: 6265,
  })
  expect(freeMemoryMb(join(directory, 'absent'))).toBeUndefined()
})

const TRACE = {
  event: 'table.trace',
  ...PAGE,
  game_ref: 'a'.repeat(32),
  page_ref: '01234567-89ab-4def-8123-456789abcdef',
  role: 'guest',
  seat: 2,
  seats: 4,
  people: 3,
  seq: 4,
  stage: 'returned',
  route: 'direct',
  turn: 12,
  hidden: false,
  elapsed_ms: 700,
  peak_permanents: 46,
  peak_tokens: 19,
  max_wait_ms: 500,
  samples: 5,
  frame_delay_ms: 65,
  recovery_ms: 320,
}

test('table observations log only bounded diagnostics and never count another start', async () => {
  const players = new PlayerCounts(':memory:')
  const server = testServer({ players })
  stop = server.stop
  const { cookie } = await server.signIn()
  const post = async (body: unknown) =>
    (await server.post('/api/table-trace', body, { Cookie: cookie })).status
  info.mockClear()
  expect(await post(TRACE)).toBe(204)
  expect(info.mock.calls).toEqual([['Table observation', TRACE]])
  expect(players.counts().day).toEqual({ registered: 0, guest: 0 })
  expect(await post(READY)).toBe(400)
  expect((await server.post('/api/game-health', TRACE)).status).toBe(400)
  for (const extra of [
    { game_ref: FAILED.match_id },
    { match_id: FAILED.match_id },
    { device_id: FAILED.device_id },
    { invite: 'reject' },
    { deck: 'reject' },
    { seat: 0 },
    { stage: 'unknown' },
    { frame_delay_ms: -1 },
  ]) {
    expect(await post({ ...TRACE, ...extra })).toBe(400)
  }
  expect(info).toHaveBeenCalledTimes(1)
})

test('exhausting the trace allowance leaves game starts and failures available', async () => {
  const post = serve()
  for (let i = 0; i < 240; i++) {
    expect(await post(TRACE, '/api/table-trace')).toBe(204)
  }
  expect(await post(TRACE, '/api/table-trace')).toBe(429)
  expect(await post(READY)).toBe(204)
  expect(await post(FAILED)).toBe(204)
})

test('one four-seat return and relay handover fit the trace body and hourly budgets', async () => {
  const post = serve()
  const guest = {
    ...TRACE,
    page_release: 'a'.repeat(40),
    browser: 'unknown',
    browser_version: 'unknown',
    game_type: 'commander-archenemy',
    route: 'forwarded',
    people: 4,
    seq: 10_000,
    samples: 100_000,
    elapsed_ms: MAX_HEALTH_MS,
    recovery_ms: MAX_HEALTH_MS,
    frame_delay_ms: MAX_HEALTH_MS,
    max_wait_ms: MAX_HEALTH_MS,
    peak_permanents: 100_000,
    peak_tokens: 100_000,
    answer_issue: 'unconfirmed',
    answer_wait_ms: MAX_HEALTH_MS,
  }
  const {
    answer_issue: _issue,
    answer_wait_ms: _wait,
    recovery_ms: _recovery,
    route: _route,
    ...host
  } = { ...guest, role: 'host', seat: 1 }
  const burst = [
    { ...host, stage: 'pagehide', working_on: 'random-position', waiting_on: 'opponent' },
    { ...host, stage: 'relay-handover' },
    {
      ...host,
      game_ref: undefined,
      stage: 'restore-started',
      via: 'reload',
      expected_guests: 14,
      restore_step: 'save',
    },
    {
      ...host,
      stage: 'restore-identified',
      via: 'reload',
      expected_guests: 14,
      restore_step: 'save',
      guest_join: true,
    },
    {
      ...host,
      stage: 'restore-resumed',
      via: 'reload',
      restore_step: 'replay',
      restore_path: 'replay',
      engine_copy: 'replay-failed',
      copy_reason: 'ai-search-unrepeatable',
      expected_guests: 14,
      saved_decision_reached: true,
      load_ms: MAX_HEALTH_MS,
      replay_ms: MAX_HEALTH_MS,
      duration_ms: MAX_HEALTH_MS,
      guest_join: true,
    },
    { ...host, stage: 'board' },
    ...[2, 3, 4].flatMap((seat) => [
      { ...guest, seat, stage: 'relay-handover' },
      { ...guest, seat, stage: 'interrupted' },
      {
        ...guest,
        seat,
        stage: 'returned',
        host_restore_ref: host.page_ref,
        guest_return: 'same-page',
      },
      { ...host, stage: 'answer-processed', answer_seat: seat, duration_ms: MAX_HEALTH_MS },
    ]),
  ]
  expect(burst).toHaveLength(18)
  for (const row of burst) {
    expect(Buffer.byteLength(JSON.stringify(row))).toBeLessThan(MAX_HEALTH_BYTES)
    expect(await post(row, '/api/table-trace')).toBe(204)
  }
  expect(Math.floor(HEALTH_PER_ADDRESS / burst.length)).toBe(13)
  expect(Math.floor(HEALTH_GLOBAL / burst.length)).toBe(555)
  const fresh = {
    ...guest,
    stage: 'board',
    recovery_ms: undefined,
    guest_return: 'fresh-page',
    guest_board_ms: MAX_HEALTH_MS,
    host_restore_ref: host.page_ref,
  }
  expect(Buffer.byteLength(JSON.stringify(fresh))).toBeLessThan(MAX_HEALTH_BYTES)
  expect(await post(fresh, '/api/table-trace')).toBe(204)
  expect(await post({ ...fresh, host_restore_ref: undefined }, '/api/table-trace')).toBe(400)

  const { game_ref: _unknownGame, ...unjoined } = host
  expect(
    await post(
      { ...unjoined, stage: 'restore-failed', restore_step: 'save', reason: 'load-failed' },
      '/api/table-trace',
    ),
  ).toBe(204)
  expect(await post({ ...unjoined, stage: 'board' }, '/api/table-trace')).toBe(400)
})

test('a sampled solo puzzle reaches the same validated receipt without exposing a match or counting a player', async () => {
  const players = new PlayerCounts(':memory:')
  const server = testServer({ players })
  stop = server.stop
  const { cookie } = await server.signIn()
  const { route, recovery_ms: _recovery, seats: _seats, ...trace } = TRACE
  const puzzle = {
    ...trace,
    game_type: 'puzzle',
    stage: 'board',
    role: 'solo',
    play: 'solo',
    seat: 1,
    people: 1,
    sample_share: 10,
  }
  const post = (body: unknown) => server.post('/api/table-trace', body, { Cookie: cookie })
  info.mockClear()
  expect((await post(puzzle)).status).toBe(204)
  expect(info.mock.calls).toEqual([['Table observation', puzzle]])
  expect(players.counts().day).toEqual({ registered: 0, guest: 0 })
  for (const extra of [
    { route },
    { sample_share: 0 },
    { sample_share: 101 },
    { play: 'friends' },
    { role: 'host' },
    { seat: 2 },
    { challenge_id: 'private' },
    { url: '#private' },
  ]) {
    expect((await post({ ...puzzle, ...extra })).status).toBe(400)
  }
  expect(info).toHaveBeenCalledTimes(1)
})
