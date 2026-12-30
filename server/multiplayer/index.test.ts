import { afterEach, expect, test } from 'bun:test'
import { Multiplayer } from './index.ts'
import { testServer } from '../test/test-support.ts'

const ORIGIN = 'http://127.0.0.1:5173'
const STATUS_PATH = '/api/friends/status'
let server: ReturnType<typeof testServer>

afterEach(() => {
  void server.stop()
})

function start(origin = ORIGIN) {
  server = testServer({}, { multiplayer: new Multiplayer(origin) })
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
  expect(await (await server.request('/api/health')).json()).not.toHaveProperty('draftGames')
})

test('status issues a stable browser cookie and only the preview origin can use it', async () => {
  start()
  const host = new URL(ORIGIN).host
  const status = await server.request(STATUS_PATH, { headers: { Host: host } })
  expect(status.status).toBe(200)
  expect(status.headers.get('Cache-Control')).toBe('no-store')
  expect(await status.json()).toEqual({ enabled: true })
  const session = status.headers.get('Set-Cookie')
  expect(session).toMatch(
    /^friend_session=[0-9a-f]{64}; Path=\/api\/friends; HttpOnly; SameSite=Lax$/,
  )
  const cookie = session!.split(';')[0]!
  const repeat = await server.request(STATUS_PATH, { headers: { Host: host, Cookie: cookie } })
  expect(repeat.status).toBe(200)
  expect(repeat.headers.has('Set-Cookie')).toBe(false)
  for (const headers of [undefined, { Host: host, Origin: 'http://elsewhere.example' }]) {
    const denied = await server.request(STATUS_PATH, { headers })
    expect(denied.status).toBe(404)
    expect(denied.headers.has('Set-Cookie')).toBe(false)
  }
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

for (const [method, path] of [
  ['POST', '/api/friends/rooms'],
  ['GET', '/api/friends/socket/0123456789abcdef0123456789abcdef'],
] as const) {
  test(`${method} ${path} reaches the ordinary 404 even with a relay session`, async () => {
    start()
    const status = await server.request(STATUS_PATH, { headers: { Origin: ORIGIN } })
    const cookie = status.headers.get('Set-Cookie')!.split(';')[0]!
    const response = await server.request(path, {
      method,
      headers: { Origin: ORIGIN, Cookie: cookie },
    })
    expect(response.status).toBe(404)
    expect(response.headers.get('X-Backend-Release')).toBe('abcdef1')
  })
}
