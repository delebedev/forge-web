import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { createContext, runInContext } from 'node:vm'
import { browserFailureDetails } from '@shared/observability/browser-failure-details'

test('failure inspection bypasses a blocked receive without adding diagnostic traffic to healthy commands', async () => {
  const events: { event: string; data?: unknown }[] = []
  let complete!: (value: string) => void
  const context = createContext({
    importScripts() {},
    performance,
    postMessage: (event: { event: string; data?: unknown }) => events.push(event),
    wakeDiagnostic: () =>
      events.push({ event: 'failure-diagnostic', data: { runtime: 'available', heapUsed: 42 } }),
    runtimeStub: {
      receive: () =>
        new Promise<string>((resolve) => {
          complete = resolve
        }),
      diagnostics: async () => JSON.stringify({ runtime: 'available', heapUsed: 42 }),
    },
  })
  runInContext(
    readFileSync(
      new URL('../../../browser-engine/worker/engine-worker.js', import.meta.url),
      'utf8',
    ),
    context,
  )
  runInContext(
    "runtime = runtimeStub; diagnosticWake = wakeDiagnostic; onmessage({ data: { type: 'send', id: 3, payload: 'private' } })",
    context,
  )
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(events.some((e) => e.event === 'reply')).toBe(false)
  expect(events.some((e) => e.event === 'failure-diagnostic')).toBe(false)
  runInContext("onmessage({ data: { type: 'failure-diagnostic' } })", context)
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(events).toContainEqual(
    expect.objectContaining({
      event: 'failure-diagnostic',
      data: { runtime: 'available', heapUsed: 42 },
    }),
  )
  expect(events.some((e) => e.event === 'reply')).toBe(false)
  complete('ok')
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(events).toContainEqual(
    expect.objectContaining({ event: 'reply', data: { id: 3, result: undefined } }),
  )
})

async function initializationFixture(
  stall: 'library' | 'facade' | 'none',
  fetchFor?: (
    contents: Record<string, string>,
  ) => (path: string, init?: RequestInit) => Promise<Response>,
) {
  const events: { event: string; data?: Record<string, unknown> }[] = []
  const contents: Record<string, string> = {
    'web/engine-worker.js': 'worker',
    'catalog/card-images.json.gz': '{}',
    'web/runtime-preload.json': '{}',
    'lib/classpath.json': '["test.jar"]',
    'lib/test.jar': 'jar',
    'catalog/cards.bin': 'archive',
  }
  const archiveHash = Array.from(
    new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('archive'))),
    (b) => b.toString(16).padStart(2, '0'),
  ).join('')
  contents['catalog/manifest.json'] = JSON.stringify({
    archive: { file: 'cards.bin', sha256: archiveHash, compressedBytes: 7 },
  })
  const assets = await Promise.all(
    Object.entries(contents).map(async ([path, text]) => {
      const bytes = new TextEncoder().encode(text)
      const sha256 = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (b) =>
        b.toString(16).padStart(2, '0'),
      ).join('')
      return {
        path,
        url: path,
        bytes: path.endsWith('.gz') ? 0 : bytes.length,
        sha256,
        contentBytes: bytes.length,
        contentSha256: sha256,
      }
    }),
  )
  let clock = 10000
  const never = new Promise(() => {})
  const context = createContext({
    importScripts() {},
    URL,
    crypto,
    TextEncoder,
    TextDecoder,
    Uint8Array,
    Blob,
    Response,
    performance: {
      now: () => ++clock,
      getEntriesByType: () => [
        {
          name: 'https://evil.invalid/4.3/private',
          startTime: 1,
          duration: 1,
          responseStatus: 200,
        },
        ...Array.from({ length: 10 }, (_, i) => ({
          name: `https://user:secret@cjrtnc.leaningtech.com/4.3/file${i}.wasm?token=private#secret`,
          startTime: 100 + i,
          duration: 5,
          responseStatus: 0,
        })),
      ],
    },
    postMessage: (event: (typeof events)[number]) => events.push(event),
    fetch: (input: string | Request, init?: RequestInit) => {
      // Hosted runtime requests arrive as Request objects carrying the stall signal.
      const fetch = fetchFor?.(contents) ?? (async (path: string) => new Response(contents[path]))
      return input instanceof Request
        ? fetch(input.url, { signal: input.signal, method: input.method })
        : fetch(input, init)
    },
    Request,
    AbortController,
    ReadableStream,
    // Worker deadlines run a thousand times faster so stall tests finish quickly.
    setTimeout: (callback: () => void, ms: number) => setTimeout(callback, ms / 1000),
    clearTimeout,
    cheerpjInit: async () => {},
    cheerpOSAddStringFile() {},
    cheerpOSRemoveStringFile() {},
    cheerpjRunLibrary: () =>
      stall === 'library'
        ? never
        : {
            forge: {
              web: {
                browser: {
                  runtime: {
                    BrowserRuntime:
                      stall === 'facade' ? never : { initialize: async () => 'catalog-version' },
                  },
                },
              },
            },
          },
    releaseStub: { schemaVersion: 2, releaseId: 'test-release', assets },
  })
  runInContext(
    readFileSync(
      new URL('../../../browser-engine/worker/engine-worker.js', import.meta.url),
      'utf8',
    ),
    context,
  )
  runInContext(
    "onmessage({data:{type:'initialize',id:7,generation:3,release:releaseStub}})",
    context,
  )
  await new Promise((resolve) => setTimeout(resolve, 10))
  return { events, context, advanceClock: (ms: number) => (clock += ms) }
}

test('initialization marks distinguish library and facade stalls without changing the pending command', async () => {
  for (const stall of ['library', 'facade'] as const) {
    const { events, context } = await initializationFixture(stall)
    const stages = events.filter((e) =>
      ['initializing', 'jars-ready', 'library-return', 'facade-ready'].includes(e.event),
    )
    expect(stages.map((e) => e.event)).toEqual(
      stall === 'library'
        ? ['initializing', 'jars-ready']
        : ['initializing', 'jars-ready', 'library-return'],
    )
    expect(stages[0].data!['workerElapsedMs'] as number).toBeLessThan(
      stages[1].data!['workerElapsedMs'] as number,
    )
    for (const stage of stages) {
      expect({ ...stage.data }).toMatchObject({
        commandId: 7,
        generation: 3,
        workerElapsedMs: expect.any(Number),
      })
    }
    expect(events.some((e) => e.event === 'reply' || e.event === 'failure-diagnostic')).toBe(false)
    runInContext("onmessage({data:{type:'failure-diagnostic'}})", context)
    const diagnostic = events.find((e) => e.event === 'failure-diagnostic')!.data!
    expect(diagnostic['runtime']).toBe('unavailable')
    const resources = diagnostic['initializationResources'] as { completedHosted: unknown[] }
    expect(resources).toMatchObject({
      commandId: 7,
      generation: 3,
      started: 5,
      completed: 5,
      truncated: true,
    })
    expect(resources.completedHosted).toHaveLength(8)
    expect(JSON.stringify(resources)).not.toMatch(/private|token|secret|evil/)
    expect(resources.completedHosted[0]).toMatchObject({
      path: '/4.3/file0.wasm',
      status: undefined,
    })
    expect(events.some((e) => e.event === 'reply')).toBe(false)
  }
})

test('owned asset bookkeeping preserves only the first failure without swallowing errors', async () => {
  const { events, context } = await initializationFixture('library')
  runInContext("fetch = async () => new Response('', {status:503})", context)
  const httpFailure = runInContext("releaseAsset('lib/test.jar')", context) as Promise<unknown>
  expect(await httpFailure.catch((error) => String(error))).toContain('503')
  runInContext("fetch = async () => {throw new Error('private network error')}", context)
  const fetchFailure = runInContext(
    "releaseAsset('web/runtime-preload.json')",
    context,
  ) as Promise<unknown>
  expect(await fetchFailure.catch((error) => String(error))).toContain('private network error')
  runInContext("onmessage({data:{type:'failure-diagnostic'}})", context)
  expect(events.at(-1)!.data!['initializationResources']).toMatchObject({
    started: 7,
    completed: 5,
    firstFailure: { path: '/lib/test.jar', kind: 'http', status: 503 },
  })
  expect(JSON.stringify(events.at(-1))).not.toContain('private network error')
})

test('successful initialization retains the ordinary catalog path and emits no failure snapshot', async () => {
  const { events } = await initializationFixture('none')
  expect(
    events
      .filter((e) =>
        ['initializing', 'jars-ready', 'library-return', 'facade-ready'].includes(e.event),
      )
      .map((e) => e.event),
  ).toEqual(['initializing', 'jars-ready', 'library-return', 'facade-ready'])
  expect(events).toContainEqual(
    expect.objectContaining({ event: 'reply', data: { id: 7, result: 'catalog-version' } }),
  )
  expect(events.some((e) => e.event === 'failure-diagnostic')).toBe(false)
})

/** A body that sends its first byte and then nothing, failing only when the request aborts. */
function stalledResponse(init?: RequestInit): Response {
  return new Response(
    new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array([0]))
        init?.signal?.addEventListener('abort', () => controller.error(init.signal!.reason))
      },
    }),
    { status: 206 },
  )
}

const MODULES = 'https://cjrtnc.leaningtech.com/4.3/17/lib/modules'

/** Fetches through the worker's global fetch, as the hosted runtime does. */
function workerFetch(context: object, url: string): Promise<string> {
  return runInContext(
    `fetch(${JSON.stringify(url)}, { method: 'GET', mode: 'cors', headers: { Range: 'bytes=0-1' } }).then((r) => r.text())`,
    context,
  ) as Promise<string>
}

test('a hosted runtime request that stops sending bytes is sent again', async () => {
  let requests = 0
  const { events, context } = await initializationFixture(
    'none',
    (contents) => async (path, init) =>
      path === MODULES
        ? ++requests === 1
          ? stalledResponse(init)
          : new Response('ok', { status: 206 })
        : new Response(contents[path]),
  )
  expect(await workerFetch(context, MODULES)).toBe('ok')
  expect(requests).toBe(2)
  expect(events.some((e) => e.event === 'download-stalled')).toBe(false)
})

test('a hosted runtime request that keeps stalling reports its path', async () => {
  let requests = 0
  const { events, context } = await initializationFixture(
    'none',
    (contents) => async (path, init) => {
      if (path === MODULES) {
        requests++
        return stalledResponse(init)
      }
      return new Response(contents[path])
    },
  )
  expect(await workerFetch(context, MODULES).catch((error) => String(error))).toContain('stalled')
  expect(requests).toBe(3)
  expect(events.filter((e) => e.event === 'download-stalled')).toEqual([
    expect.objectContaining({ data: { path: '/4.3/17/lib/modules', attempts: 3 } }),
  ])
})

test('a quiet release asset is never interrupted', async () => {
  let release!: () => void
  const held = new Promise<void>((resolve) => (release = resolve))
  let jarRequests = 0
  const { events } = await initializationFixture('none', (contents) => async (path, init) => {
    if (path === 'lib/test.jar') {
      // The browser holds this request while the lobby warmup downloads the same file.
      jarRequests++
      await new Promise<void>((resolve, reject) => {
        void held.then(resolve)
        init?.signal?.addEventListener('abort', () => reject(init.signal!.reason))
      })
    }
    return new Response(contents[path])
  })
  await new Promise((resolve) => setTimeout(resolve, 60))
  release()
  await settled(events, 'reply')
  expect(jarRequests).toBe(1)
  expect(events).toContainEqual(
    expect.objectContaining({ event: 'reply', data: { id: 7, result: 'catalog-version' } }),
  )
})

async function settled(events: { event: string }[], name: string) {
  for (let i = 0; i < 200 && !events.some((e) => e.event === name); i++) {
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}

test('a slow release download reports progress', async () => {
  const { events } = await initializationFixture('none', (contents) => async (path) => {
    if (path !== 'lib/test.jar') {
      return new Response(contents[path])
    }
    const bytes = new TextEncoder().encode(contents[path])
    let sent = 0
    return new Response(
      new ReadableStream({
        async pull(controller) {
          await new Promise((resolve) => setTimeout(resolve, 10))
          if (sent === bytes.length) {
            controller.close()
          } else {
            controller.enqueue(bytes.slice(sent, ++sent))
          }
        },
      }),
    )
  })
  await settled(events, 'reply')
  expect(events).toContainEqual(
    expect.objectContaining({ event: 'reply', data: { id: 7, result: 'catalog-version' } }),
  )
  expect(events.some((e) => e.event === 'download-progress')).toBe(true)
})

test('a hosted request waiting behind a live download on a slow link is not treated as stalled', async () => {
  let slowDone!: () => void
  const slowFinished = new Promise<void>((resolve) => (slowDone = resolve))
  let queuedRequests = 0
  const { events, context } = await initializationFixture(
    'none',
    (contents) => async (path, init) => {
      if (path === `${MODULES}?slow`) {
        let sent = 0
        return new Response(
          new ReadableStream({
            async pull(controller) {
              await new Promise((resolve) => setTimeout(resolve, 10))
              if (++sent > 6) {
                controller.close()
                slowDone()
              } else {
                controller.enqueue(new Uint8Array([sent]))
              }
            },
          }),
        )
      }
      if (path === MODULES) {
        queuedRequests++
        await new Promise<void>((resolve, reject) => {
          void slowFinished.then(resolve)
          init?.signal?.addEventListener('abort', () => reject(init.signal!.reason))
        })
        return new Response('late', { status: 206 })
      }
      return new Response(contents[path])
    },
  )
  const [, queued] = await Promise.all([
    workerFetch(context, `${MODULES}?slow`),
    workerFetch(context, MODULES),
  ])
  expect(queued).toBe('late')
  expect(queuedRequests).toBe(1)
  expect(events.some((e) => e.event === 'download-stalled')).toBe(false)
})

test('a running lobby warmup counts as download activity', async () => {
  let requests = 0
  const { events, context } = await initializationFixture(
    'none',
    (contents) => async (path, init) => {
      if (path === MODULES) {
        requests++
        return stalledResponse(init)
      }
      return new Response(contents[path])
    },
  )
  runInContext("onmessage({ data: { type: 'warmup', running: true } })", context)
  const result = workerFetch(context, MODULES).catch((error) => String(error))
  await new Promise((resolve) => setTimeout(resolve, 80))
  expect(requests).toBe(1)
  runInContext("onmessage({ data: { type: 'warmup', running: false } })", context)
  expect(await result).toContain('stalled')
  expect(requests).toBe(3)
  expect(events.some((e) => e.event === 'download-stalled')).toBe(true)
})

test('an outstanding release asset request counts as download activity', async () => {
  let release!: () => void
  const held = new Promise<void>((resolve) => (release = resolve))
  let requests = 0
  const { context } = await initializationFixture('none', (contents) => async (path, init) => {
    if (path === MODULES) {
      requests++
      return requests === 1 ? stalledResponse(init) : new Response('ok', { status: 206 })
    }
    if (path === 'lib/test.jar') {
      await held
    }
    return new Response(contents[path])
  })
  const asset = runInContext(
    "fetch('lib/test.jar').then((r) => r.text())",
    context,
  ) as Promise<string>
  const hosted = workerFetch(context, MODULES)
  await new Promise((resolve) => setTimeout(resolve, 80))
  expect(requests).toBe(1)
  release()
  expect(await asset).toBe('jar')
  expect(await hosted).toBe('ok')
  expect(requests).toBe(2)
})

test('a late stall timer waits another period instead of aborting', async () => {
  let requests = 0
  const { context, advanceClock } = await initializationFixture(
    'none',
    (contents) => async (path, init) => {
      if (path === MODULES) {
        requests++
        if (requests > 1) {
          return new Response('ok', { status: 206 })
        }
        // The worker was suspended: the stall timer fires long after it was due.
        advanceClock(60_000)
        return new Promise<Response>((_, reject) =>
          init?.signal?.addEventListener('abort', () => reject(init.signal!.reason)),
        )
      }
      return new Response(contents[path])
    },
  )
  const hosted = workerFetch(context, MODULES)
  await new Promise((resolve) => setTimeout(resolve, 22))
  expect(requests).toBe(1)
  expect(await hosted).toBe('ok')
  expect(requests).toBe(2)
})

test('responses the runtime cannot rebuild and caller-owned requests pass through unchanged', async () => {
  const native: unknown[] = []
  const failed = Response.error()
  const { context } = await initializationFixture('none', (contents) => async (path, init) => {
    native.push(init?.signal)
    return path === MODULES ? failed : new Response(contents[path])
  })
  context['failed'] = failed
  expect(
    await runInContext(`fetch(${JSON.stringify(MODULES)}).then((r) => r === failed)`, context),
  ).toBe(true)
  const signal = new AbortController().signal
  context['callerSignal'] = signal
  native.length = 0
  await runInContext(`fetch(${JSON.stringify(MODULES)}, { signal: callerSignal })`, context)
  expect(native).toEqual([signal])
  native.length = 0
  await runInContext(
    `fetch(new Request(${JSON.stringify(MODULES)}, { signal: callerSignal }))`,
    context,
  )
  expect(native).toEqual([signal])
  expect(await runInContext("fetch('lib/test.jar', null).then((r) => r.text())", context)).toBe(
    'jar',
  )
})

const MISSING = 'https://cjrtnc.leaningtech.com/4.3/17/lib/missing.jar'
const OPTIONAL = 'https://cjrtnc.leaningtech.com/4.3/17/lib/optional.jar'
const BROKEN = 'https://cjrtnc.leaningtech.com/4.3/17/lib/broken.wasm'

/** Loads the worker with hosted fetches answered by `fetch` and the given runtime stub. */
function workerContext(
  events: { event: string; data?: Record<string, unknown> }[],
  runtimeStub: Record<string, unknown>,
) {
  const context = createContext({
    importScripts() {},
    performance,
    setTimeout,
    clearTimeout,
    AbortController,
    Request,
    Response,
    Blob,
    URL,
    fetch: async (input: Request | string) => {
      const url = new URL(typeof input === 'string' ? input : input.url)
      if (url.pathname.endsWith('/broken.wasm')) {
        // Headers arrive, then the connection drops while the body is read.
        return new Response(
          new ReadableStream({
            pull(controller) {
              controller.error(new TypeError('private network error'))
            },
          }),
          { status: 503 },
        )
      }
      if (url.pathname.endsWith('.jar')) {
        return new Response('', { status: 404 })
      }
      throw new TypeError('private network error')
    },
    postMessage: (event: { event: string; data?: Record<string, unknown> }) => events.push(event),
    runtimeStub,
  })
  runInContext(
    readFileSync(
      new URL('../../../browser-engine/worker/engine-worker.js', import.meta.url),
      'utf8',
    ),
    context,
  )
  return context
}

test('a failed command names its hosted request that got no response over its HTTP errors', async () => {
  const events: { event: string; data?: Record<string, unknown> }[] = []
  const requests: Record<string, string[]> = {
    'lost-then-404': [`${MODULES}?token=private`, MISSING],
    '404-then-lost': [MISSING, MODULES],
    'two-404s': [MISSING, OPTIONAL],
    'broken-body': [BROKEN],
    // Fails with no hosted request, so nothing from the previous command may carry over.
    quiet: [],
  }
  const context: object = workerContext(events, {
    // The hosted runtime swallows its fetch errors and fails the command without them.
    receive: async (payload: string) => {
      for (const url of requests[payload]!) {
        await runInContext(`fetch(${JSON.stringify(url)}).catch(() => {})`, context)
      }
      return false
    },
  })
  runInContext(
    `runtime = runtimeStub; ${Object.keys(requests)
      .map(
        (payload, id) => `onmessage({ data: { type: 'send', id: ${id}, payload: '${payload}' } });`,
      )
      .join(' ')}`,
    context,
  )
  await new Promise((resolve) => setTimeout(resolve, 20))
  const replies = events.filter((e) => e.event === 'reply').map((e) => e.data)
  const failed = (id: number, hostedFailure?: { path: string; status: number }) => ({
    id,
    error: expect.stringContaining('Game action failed'),
    ...(hostedFailure ? { hostedFailure } : {}),
  })
  expect(replies).toEqual([
    failed(0, { path: '/4.3/17/lib/modules', status: 0 }),
    failed(1, { path: '/4.3/17/lib/modules', status: 0 }),
    failed(2, { path: '/4.3/17/lib/missing.jar', status: 404 }),
    failed(3, { path: '/4.3/17/lib/broken.wasm', status: 503 }),
    failed(4),
  ])
  expect(replies[4]).not.toHaveProperty('hostedFailure')
  expect(JSON.stringify(replies)).not.toMatch(/private/)
})

test('a failed command names the thrown class whether or not the stack repeats it', async () => {
  const stacks = {
    chromium: 'TypeError: Failed to fetch\n    at advice (worker.js:1:2)',
    gecko: 'advice@worker.js:1:2\n',
    empty: '',
  }
  for (const [engine, stack] of Object.entries(stacks)) {
    const events: { event: string; data?: Record<string, unknown> }[] = []
    const context = workerContext(events, {
      advice: async () => {
        throw Object.assign(new TypeError('Failed to fetch'), { stack })
      },
    })
    runInContext("runtime = runtimeStub; onmessage({ data: { type: 'advice', id: 1 } })", context)
    await new Promise((resolve) => setTimeout(resolve, 0))
    const error = String(events.find((e) => e.event === 'reply')!.data!['error'])
    expect({ engine, line: error.split('\n', 1)[0] }).toEqual({
      engine,
      line: 'TypeError: Failed to fetch',
    })
    expect(
      browserFailureDetails(Object.assign(new Error(error), { name: 'BrowserEngineFailure' }))
        .exceptionClass,
    ).toBe('TypeError')
  }
})
