import { afterEach, expect, test } from 'bun:test'
import { browserErrorRoutes, MAX_ENVELOPE_BYTES } from './browser-errors.ts'
import { serveRoutes } from './platform/http.ts'
import { InMemoryRateLimiter } from './platform/rate-limit.ts'
import { testServer } from './test/test-support.ts'

const DSN = 'https://publickey@ingest.example.test/42'
let stop: (() => void) | undefined
afterEach(() => stop?.())

function envelope(dsn: string, padding = '') {
  return `${JSON.stringify({ event_id: 'e1', dsn })}\n{"type":"event"}\n{"message":"boom${padding}"}\n`
}

function tunnel(
  forwardStatus = 200,
  limiter?: InMemoryRateLimiter,
  forwardHeaders: Record<string, string> = {},
) {
  const forwarded: { url: string; body: string; type: string | null }[] = []
  const forward = (async (url: string, init: RequestInit) => {
    forwarded.push({
      url,
      body: new TextDecoder().decode(init.body as Uint8Array),
      type: new Headers(init.headers).get('Content-Type'),
    })
    return new Response(null, { status: forwardStatus, headers: forwardHeaders })
  }) as unknown as typeof fetch
  const { routes, fetch: fallback } = serveRoutes(
    browserErrorRoutes({ dsn: DSN, forward, ...(limiter ? { limiter } : {}) }),
    { release: 'abcdef1', trustProxyHeaders: false, playerOf: () => null },
  )
  const server = Bun.serve({ hostname: '127.0.0.1', port: 0, routes, fetch: fallback })
  stop = () => server.stop(true)
  const post = (body: BodyInit) =>
    fetch(`http://127.0.0.1:${server.port}/api/errors`, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
      body,
    })
  return { post, forwarded }
}

test('an envelope for the configured DSN is forwarded to its ingest unchanged', async () => {
  const { post, forwarded } = tunnel()
  const body = envelope(DSN)

  expect((await post(body)).status).toBe(200)
  expect(forwarded).toEqual([
    {
      url: 'https://ingest.example.test/api/42/envelope/?sentry_version=7&sentry_key=publickey',
      body,
      type: 'application/x-sentry-envelope',
    },
  ])
})

test('envelopes for another DSN or without one are rejected and never forwarded', async () => {
  const { post, forwarded } = tunnel()
  for (const body of [
    envelope('https://publickey@elsewhere.example.test/42'),
    envelope('https://otherkey@ingest.example.test/42'),
    envelope('https://publickey@ingest.example.test/43'),
    '{"event_id":"e1"}\n{}\n',
    'not an envelope',
  ]) {
    expect((await post(body)).status).toBe(400)
  }
  expect(forwarded).toEqual([])
})

test('an oversized envelope is refused with 413 before forwarding', async () => {
  const { post, forwarded } = tunnel()
  const big = envelope(DSN, 'x'.repeat(MAX_ENVELOPE_BYTES))
  expect((await post(big)).status).toBe(413)
  // A streamed body without a declared length is cut off as well.
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(big))
      controller.close()
    },
  })
  expect((await post(stream)).status).toBe(413)
  expect(forwarded).toEqual([])
})

test('one address is limited per hour, and ingest back-off reaches the browser', async () => {
  let now = 0
  const { post, forwarded } = tunnel(429, new InMemoryRateLimiter(() => now), {
    'Retry-After': '60',
    'X-Sentry-Rate-Limits': '60:error',
  })
  const first = await post(envelope(DSN))
  expect(first.status).toBe(429)
  expect(first.headers.get('X-Sentry-Rate-Limits')).toBe('60:error')
  for (let i = 1; i < 60; i++) {
    await post(envelope(DSN))
  }
  expect(forwarded).toHaveLength(60)
  const limited = await post(envelope(DSN))
  expect(limited.status).toBe(429)
  expect(forwarded).toHaveLength(60)
  now += 60 * 60 * 1000
  await post(envelope(DSN))
  expect(forwarded).toHaveLength(61)
})

test('the product server leaves the route off without a configured DSN', async () => {
  const server = testServer()
  stop = server.stop
  expect((await server.post('/api/errors', envelope(DSN))).status).toBe(404)
})
