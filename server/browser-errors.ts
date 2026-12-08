import { InMemoryRateLimiter } from './platform/rate-limit.ts'
import { empty, type Routes } from './platform/http.ts'

const HOUR_MS = 60 * 60 * 1000
/** Larger than any browser report; one carries at most a bounded failure snapshot. */
export const MAX_ENVELOPE_BYTES = 256 * 1024
/** Upstream answers the browser SDK reads to back off. */
const PASSED_HEADERS = ['Retry-After', 'X-Sentry-Rate-Limits']

interface Dsn {
  origin: string
  path: string
  projectId: string
  publicKey: string
}

function parseDsn(value: string): Dsn | null {
  try {
    const url = new URL(value)
    const segments = url.pathname.split('/')
    const projectId = segments.pop() ?? ''
    if (!url.username || !/^\d+$/.test(projectId)) {
      return null
    }
    return { origin: url.origin, path: segments.join('/'), projectId, publicKey: url.username }
  } catch {
    return null
  }
}

const sameDsn = (a: Dsn, b: Dsn) =>
  a.origin === b.origin &&
  a.path === b.path &&
  a.projectId === b.projectId &&
  a.publicKey === b.publicKey

/** The body, or null once it passes `limit` bytes. */
async function readBounded(req: Request, limit: number): Promise<Uint8Array<ArrayBuffer> | null> {
  if (Number(req.headers.get('Content-Length') ?? 0) > limit) {
    return null
  }
  const chunks: Uint8Array[] = []
  let size = 0
  const reader = req.body?.getReader()
  for (let read = await reader?.read(); read && !read.done; read = await reader!.read()) {
    size += read.value.byteLength
    if (size > limit) {
      await reader!.cancel()
      return null
    }
    chunks.push(read.value)
  }
  const body = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) {
    body.set(chunk, offset)
    offset += chunk.byteLength
  }
  return body
}

/** The envelope header's `dsn`: the first line of the envelope is a JSON object. */
function envelopeDsn(body: Uint8Array): Dsn | null {
  const end = body.indexOf(0x0a)
  try {
    const header: unknown = JSON.parse(
      new TextDecoder().decode(end < 0 ? body : body.subarray(0, end)),
    )
    const dsn = (header as { dsn?: unknown } | null)?.dsn
    return typeof dsn === 'string' ? parseDsn(dsn) : null
  } catch {
    return null
  }
}

export interface BrowserErrorOptions {
  /** The browser bundle's reporting DSN; blank turns the route off. */
  dsn: string
  limiter?: InMemoryRateLimiter
  forward?: typeof fetch
}

/**
 * `POST /api/errors`: browser error reports from our own origin, so blockers of the third-party
 * ingest do not silence them. Only envelopes for the configured DSN are forwarded.
 */
export function browserErrorRoutes({
  dsn,
  limiter = new InMemoryRateLimiter(),
  forward = fetch,
}: BrowserErrorOptions): Routes {
  const target = dsn.trim() ? parseDsn(dsn.trim()) : null
  return {
    '/api/errors': {
      POST: async (ctx) => {
        if (!target) {
          return empty(404)
        }
        const allowed = limiter.check(
          { key: `errors:ip:${ctx.ip}`, limit: 60, windowMs: HOUR_MS },
          { key: 'errors:global', limit: 5_000, windowMs: HOUR_MS },
        )
        if (!allowed) {
          return empty(429)
        }
        const body = await readBounded(ctx.req, MAX_ENVELOPE_BYTES)
        if (!body) {
          return empty(413)
        }
        const claimed = envelopeDsn(body)
        if (!claimed || !sameDsn(claimed, target)) {
          return empty(400)
        }
        const url = `${target.origin}${target.path}/api/${target.projectId}/envelope/?sentry_version=7&sentry_key=${encodeURIComponent(target.publicKey)}`
        let upstream: Response
        try {
          upstream = await forward(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-sentry-envelope' },
            body,
            signal: AbortSignal.timeout(10_000),
          })
        } catch {
          return empty(502)
        }
        await upstream.body?.cancel()
        const headers = new Headers()
        for (const name of PASSED_HEADERS) {
          const value = upstream.headers.get(name)
          if (value !== null) {
            headers.set(name, value)
          }
        }
        return empty(upstream.ok ? 200 : upstream.status === 429 ? 429 : 502, headers)
      },
    },
  }
}
