import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'

const ORIGIN = 'https://forge.example.test'
const SHELL_MANIFEST = '/nearby-offline.json'
const ENGINE_MANIFEST = '/browser-engine/release.json'
const ENGINE_WORKER = 'web/engine-wasm-worker.js'
const ENGINE_MODULE = 'wasm/engine-wasm.wasm.br'
const CARD_INDEX = 'catalog/card-index.json.br'
const enginePath = (path: string) =>
  `/browser-engine/objects/${'e'.repeat(64)}/${path.split('/').at(-1)}`
const workerSource = readFileSync(new URL('./nearby-offline-worker.js', import.meta.url), 'utf8')

function offlineWorker() {
  const files = new Map<string, Response>()
  const calls: { path: string; credentials?: RequestCredentials }[] = []
  const storage = new Map<string, Map<string, Response>>()
  const stalled = new Set<string>()
  const listeners = new Map<string, (event: any) => void>()
  const copy = (value: Response | undefined) => value?.clone()
  const cacheStorage = {
    match: async (path: string, { cacheName }: { cacheName: string }) =>
      copy(storage.get(cacheName)?.get(path)),
    async open(cacheName: string) {
      const cache = storage.get(cacheName) ?? new Map<string, Response>()
      storage.set(cacheName, cache)
      return {
        put: async (path: string, response: Response) => void cache.set(path, copy(response)!),
        match: async (path: string) => copy(cache.get(path)),
        keys: async () => Array.from(cache.keys(), (path) => new Request(ORIGIN + path)),
      }
    },
    has: async (name: string) => storage.has(name),
    keys: async () => [...storage.keys()],
    delete: async (name: string) => storage.delete(name),
  }
  function publish(revision: string) {
    const shell = `/assets/nearby-shell-${revision}.html`
    const asset = `/assets/app-${revision}.js`
    files.set(SHELL_MANIFEST, Response.json({ shell, assets: [asset, '/manifest.webmanifest'] }))
    files.set('/manifest.webmanifest', Response.json({ start_url: '/' }))
    files.set(shell, new Response(`shell ${revision}`))
    files.set(asset, new Response(`asset ${revision}`))
    const engine = [ENGINE_WORKER, ENGINE_MODULE, CARD_INDEX]
    files.set(
      ENGINE_MANIFEST,
      Response.json({
        schemaVersion: 2,
        releaseId: revision,
        runtimes: {
          wasm: { worker: ENGINE_WORKER, startupAssets: [ENGINE_MODULE] },
        },
        assets: engine.map((path) => ({ path, url: enginePath(path) })),
      }),
    )
    for (const path of engine) {
      files.set(
        enginePath(path),
        new Response(path, {
          headers: path.endsWith('.br') ? { 'Content-Encoding': 'br' } : {},
        }),
      )
    }
  }
  let online = true
  const serviceWorker = {
    location: { origin: ORIGIN },
    addEventListener: (name: string, listener: (event: any) => void) =>
      void listeners.set(name, listener),
  }
  runInNewContext(workerSource, {
    AbortSignal: { timeout: (ms: number) => AbortSignal.timeout(Math.min(ms, 25)) },
    Headers,
    Response,
    URL,
    caches: cacheStorage,
    crypto,
    self: serviceWorker,
    fetch: async (input: string | { url: string }, init?: RequestInit) => {
      const path = new URL(typeof input === 'string' ? input : input.url, ORIGIN).pathname
      calls.push({ path, credentials: init?.credentials })
      if (!online) {
        throw new Error('origin stopped')
      }
      if (stalled.has(path)) {
        const body = new ReadableStream({
          start(stream) {
            init?.signal?.addEventListener('abort', () => stream.error(init.signal?.reason))
          },
        })
        return new Response(body)
      }
      return copy(files.get(path)) ?? new Response('', { status: 404 })
    },
  })

  return {
    files,
    calls,
    storage,
    stalled,
    publish,
    closeOrigin: () => void (online = false),
    message(action: 'status' | 'prepare') {
      return new Promise<string>((resolve, reject) => {
        listeners.get('message')?.({
          data: { forgeNearby: action },
          ports: [{ postMessage: resolve }],
          waitUntil: (result: Promise<unknown>) => void result.catch(reject),
        })
      })
    },
    intercepted(
      path: string,
      mode: RequestMode = 'cors',
      method = 'GET',
      headers = new Headers(),
      cache: RequestCache = 'default',
    ) {
      let response: Promise<Response> | undefined
      listeners.get('fetch')?.({
        request: { url: new URL(path, ORIGIN).href, method, mode, headers, cache },
        respondWith: (result: Promise<Response>) => void (response = result),
      })
      return response
    },
  }
}

test('prepares only on request and serves the shell and complete engine after the origin stops', async () => {
  const worker = offlineWorker()
  worker.publish('one')
  expect(await worker.message('status')).toBe('unprepared')
  expect(worker.calls).toEqual([])
  expect(worker.storage.size).toBe(0)

  expect(await worker.message('prepare')).toBe('ready')
  expect(worker.calls.every(({ credentials }) => credentials === 'omit')).toBe(true)
  worker.closeOrigin()
  for (const route of ['/', '/play/game', '/play/friends?format=constructed', '/play/table?as=2']) {
    expect(await (await worker.intercepted(route, 'navigate'))?.text()).toBe('shell one')
  }
  const release = await (await worker.intercepted(ENGINE_MANIFEST))?.json()
  expect(release?.releaseId).toBe('one')
  expect(await (await worker.intercepted('/assets/app-one.js'))?.text()).toBe('asset one')
  for (const path of [ENGINE_WORKER, ENGINE_MODULE, CARD_INDEX]) {
    expect(await (await worker.intercepted(enginePath(path)))?.text()).toBe(path)
  }
  expect(await worker.message('status')).toBe('ready')
  for (const cache of worker.storage.values()) {
    cache.delete(enginePath(ENGINE_MODULE))
  }
  expect(await worker.message('status')).toBe('unprepared')
})

test('an engine integrity retry goes past the prepared kit without removing its files', async () => {
  const worker = offlineWorker()
  worker.publish('one')
  expect(await worker.message('prepare')).toBe('ready')
  const path = enginePath(ENGINE_MODULE)
  expect(await (await worker.intercepted(path))?.text()).toBe(ENGINE_MODULE)
  expect(worker.intercepted(path, 'cors', 'GET', new Headers(), 'reload')).toBeUndefined()
  expect(await (await worker.intercepted(path))?.text()).toBe(ENGINE_MODULE)
})

test('leaves authenticated requests and unrelated navigations on the network', async () => {
  const worker = offlineWorker()
  worker.publish('one')
  expect(await worker.message('prepare')).toBe('ready')
  expect(worker.intercepted('/api/auth/me')).toBeUndefined()
  expect(worker.intercepted('/api/decks')).toBeUndefined()
  expect(worker.intercepted('/api/friends/socket/table/example')).toBeUndefined()
  expect(worker.intercepted('/version.json')).toBeUndefined()
  expect(worker.intercepted('/login', 'navigate')).toBeUndefined()
  expect(worker.intercepted('/play/friends', 'cors', 'POST')).toBeUndefined()
  expect(worker.intercepted('https://other.example.test/assets/app-one.js')).toBeUndefined()
  expect(
    worker.intercepted('/assets/app-one.js', 'cors', 'GET', new Headers({ Range: 'bytes=0-1' })),
  ).toBeUndefined()
  expect((await worker.intercepted('/', 'navigate'))?.status).toBe(404)
  worker.files.set(
    '/',
    new Response('live page', {
      headers: { 'Content-Encoding': 'gzip', 'Content-Length': '45', 'Content-Type': 'text/html' },
    }),
  )
  const page = await worker.intercepted('/', 'navigate')
  expect(await page?.text()).toBe('live page')
  expect(page?.headers.get('Content-Type')).toBe('text/html')
  expect(page?.headers.has('Content-Encoding')).toBe(false)
  expect(page?.headers.has('Content-Length')).toBe(false)
  worker.files.set(ENGINE_MANIFEST, Response.json({ releaseId: 'live engine' }))
  const release = await (await worker.intercepted(ENGINE_MANIFEST))?.json()
  expect(release?.releaseId).toBe('live engine')
})

test('keeps the previous complete kit when a preparation fails and can retry', async () => {
  const worker = offlineWorker()
  worker.publish('one')
  expect(await worker.message('prepare')).toBe('ready')

  worker.publish('two')
  worker.files.set(enginePath(ENGINE_MODULE), new Response('no Brotli headers'))
  expect(await worker.message('prepare')).toBe('error')
  expect(await worker.message('status')).toBe('refresh-needed')
  expect(worker.storage.size).toBe(2)

  worker.files.set('/', new Response('', { status: 503 }))
  expect(await (await worker.intercepted('/', 'navigate'))?.text()).toBe('shell one')

  worker.publish('three')
  expect(await worker.message('prepare')).toBe('ready')
  worker.closeOrigin()
  expect(await (await worker.intercepted('/', 'navigate'))?.text()).toBe('shell three')
  expect(worker.storage.size).toBe(2)
})

test('checks the live engine and shell independently and keeps the complete kit ready offline', async () => {
  const worker = offlineWorker()
  worker.publish('one')
  expect(await worker.message('prepare')).toBe('ready')
  expect(await worker.message('status')).toBe('ready')
  const firstShell = worker.files.get(SHELL_MANIFEST)!
  const firstEngine = worker.files.get(ENGINE_MANIFEST)!

  worker.publish('two')
  expect(await worker.message('status')).toBe('refresh-needed')
  worker.files.set(SHELL_MANIFEST, firstShell)
  expect(await worker.message('status')).toBe('refresh-needed')

  worker.publish('two')
  worker.files.set(ENGINE_MANIFEST, firstEngine)
  expect(await worker.message('status')).toBe('refresh-needed')
  worker.closeOrigin()
  expect(await worker.message('status')).toBe('ready')
})

test('falls back when a live navigation or engine manifest sends headers then stalls', async () => {
  const worker = offlineWorker()
  worker.publish('one')
  expect(await worker.message('prepare')).toBe('ready')

  worker.stalled.add('/')
  worker.stalled.add(ENGINE_MANIFEST)
  const [shell, release] = await Promise.all([
    worker.intercepted('/', 'navigate')?.then((response) => response.text()),
    worker.intercepted(ENGINE_MANIFEST)?.then((response) => response.json()),
  ])
  expect(shell).toBe('shell one')
  expect(release?.releaseId).toBe('one')
})
