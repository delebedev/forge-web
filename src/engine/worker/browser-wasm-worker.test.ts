import { expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { createContext, runInContext } from 'node:vm'
import { gzipSync } from 'node:zlib'
import { workerSource } from '../../../scripts/build/browser-worker-source.mjs'
import { fallbackStage } from './browser-runtime'
import type { BrowserFailureStage } from '@shared/observability/analytics'

type WorkerEvent = { event: string; data?: unknown }

const WASM_MAGIC = [0x00, 0x61, 0x73, 0x6d]
const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const text = (value: string) => new TextEncoder().encode(value)

// The fake module's loader: it reads the module body like a compiler would, rejects anything
// that is not Wasm, and answers a facade whose calls the test controls through `fake`.
const FAKE_LOADER = `
globalThis.ForgeWasmEngine = {
  async instantiate(response, host) {
    if (response.headers.get('content-type') !== 'application/wasm') throw new Error('wrong type')
    const bytes = new Uint8Array(await response.arrayBuffer())
    if (bytes[0] !== 0 || bytes[1] !== 0x61 || bytes[2] !== 0x73 || bytes[3] !== 0x6d) {
      throw new WebAssembly.CompileError('expected magic word 00 61 73 6d')
    }
    fake.moduleBytes = bytes.byteLength
    fake.host = host
    return fake.facade
  },
}`

type Fixture = {
  module?: Uint8Array
  moduleSha?: string
  archiveSha?: string
  facade?: Record<string, unknown>
}

async function wasmWorker(options: Fixture = {}) {
  const raw = new Uint8Array([...WASM_MAGIC, 1, 0, 0, 0, ...new Array(4096).fill(7)])
  const module = options.module ?? gzipSync(raw)
  const files: Record<string, Uint8Array> = {
    'web/engine-wasm-worker.js': text('worker'),
    'catalog/card-images.json.gz': gzipSync(text('{"0:island":["island.jpg"]}')),
    'wasm/engine-loader.js': text(FAKE_LOADER),
    'wasm/engine.wasm.gz': module,
    'catalog/cards.bin': text('archive'),
    'catalog/card-index.bin': text('index'),
    'catalog/card-names.bin': text('names'),
  }
  files['catalog/manifest.json'] = text(
    JSON.stringify({
      archive: {
        file: 'cards.bin',
        sha256: options.archiveSha ?? sha256(files['catalog/cards.bin']!),
        compressedBytes: 7,
      },
      index: { file: 'card-index.bin', sha256: sha256(files['catalog/card-index.bin']!), bytes: 5 },
      cardNames: {
        file: 'card-names.bin',
        sha256: sha256(files['catalog/card-names.bin']!),
        bytes: 5,
      },
    }),
  )
  const assets = Object.entries(files).map(([path, bytes]) => ({
    path,
    url: `/browser-engine/objects/${path}`,
    bytes: bytes.byteLength,
    sha256: path === 'wasm/engine.wasm.gz' ? (options.moduleSha ?? sha256(bytes)) : sha256(bytes),
  }))
  const events: WorkerEvent[] = []
  const calls: unknown[][] = []
  const fake: Record<string, unknown> = {
    facade: {
      addFile: (path: string, bytes: Uint8Array) => calls.push(['addFile', path, bytes.byteLength]),
      removeFile: (path: string) => calls.push(['removeFile', path]),
      initializeWithCardNames: async (...args: unknown[]) => {
        calls.push(['initializeWithCardNames', ...args])
        return 'catalog-1'
      },
      start: async (...args: unknown[]) => {
        calls.push(['start', ...args])
        return JSON.stringify({ matchId: args[3] })
      },
      ...options.facade,
    },
  }
  const context = createContext({
    fake,
    URL: { createObjectURL: () => 'blob:loader', revokeObjectURL() {} },
    crypto,
    TextEncoder,
    TextDecoder,
    Uint8Array,
    Blob,
    Response,
    ReadableStream,
    DecompressionStream,
    WebAssembly,
    performance,
    setTimeout,
    clearTimeout,
    postMessage: (event: WorkerEvent) => events.push(event),
    fetch: async (url: string) => {
      const asset = assets.find((entry) => entry.url === url)
      return asset ? new Response(files[asset.path] as BodyInit) : new Response('', { status: 404 })
    },
  })
  context['importScripts'] = () => runInContext(FAKE_LOADER, context)
  runInContext(workerSource('engine-wasm-worker.js'), context)
  const send = (command: Record<string, unknown>) =>
    runInContext(`onmessage({ data: ${JSON.stringify(command)} })`, context)
  const reply = (id: number) =>
    events.find((e) => e.event === 'reply' && (e.data as { id: number }).id === id)?.data as
      { id: number; result?: unknown; error?: string } | undefined
  const settled = async (id: number) => {
    for (let i = 0; i < 200 && !reply(id); i++) {
      await new Promise((resolve) => setTimeout(resolve, 1))
    }
    return reply(id)
  }
  const release = {
    schemaVersion: 2,
    releaseId: 'wasm-release',
    assets,
    startupAssets: [],
    runtimes: {
      wasm: {
        worker: 'web/engine-wasm-worker.js',
        startupAssets: [],
        module: 'wasm/engine.wasm.gz',
        loader: 'wasm/engine-loader.js',
      },
    },
  }
  const initialize = async () => {
    send({ type: 'initialize', id: 1, generation: 1, release })
    return settled(1)
  }
  const names = () => events.map((e) => e.event)
  // The host's stage for each worker mark, as `BrowserEngine` records it.
  const stages: Record<string, BrowserFailureStage> = {
    initializing: 'initializing',
    'release-ready': 'release-ready',
    'runtime-ready': 'runtime-ready',
    'facade-ready': 'engine-ready',
  }
  const lastStage = () => stages[[...names()].reverse().find((name) => name in stages)!]!
  return { events, calls, fake, send, settled, initialize, names, lastStage }
}

test('the Wasm worker announces itself and initializes in the contract order', async () => {
  const worker = await wasmWorker()

  expect(worker.events[0]).toMatchObject({
    event: 'worker-online',
    data: { runtimeReady: true, runtimeVersion: 'wasm' },
  })
  expect((await worker.initialize())?.result).toBe('catalog-1')

  const lifecycle = worker
    .names()
    .filter((name) => !['download-progress', 'module-progress'].includes(name))
  expect(lifecycle).toEqual([
    'worker-online',
    'command-start',
    'initializing',
    'release-ready',
    'runtime-ready',
    'facade-ready',
    'catalog-download-start',
    'catalog-assets-ready',
    'initialized',
    'reply',
  ])
  const progress = worker.events.filter((e) => e.event === 'module-progress')
  expect(progress.length).toBeGreaterThan(0)
  expect(progress.at(-1)!.data).toEqual({
    loadedBytes: expect.any(Number),
    totalBytes: expect.any(Number),
  })
  const { loadedBytes, totalBytes } = progress.at(-1)!.data as Record<string, number>
  expect(loadedBytes).toBe(totalBytes)
  expect(worker.names().indexOf('module-progress')).toBeLessThan(
    worker.names().indexOf('runtime-ready'),
  )
  expect(worker.fake['moduleBytes']).toBe(4104)
  expect(worker.calls).toEqual([
    ['addFile', '/str/cards.bin', 7],
    ['addFile', '/str/card-index.bin', 5],
    ['addFile', '/str/card-names.bin', 5],
    [
      'initializeWithCardNames',
      '/str/cards.bin',
      expect.stringMatching(/^\/files\/browser-engine\//),
      '/str/card-index.bin',
      expect.any(String),
      true,
      '/str/card-names.bin',
    ],
    ['removeFile', '/str/cards.bin'],
    ['removeFile', '/str/card-index.bin'],
    ['removeFile', '/str/card-names.bin'],
  ])
})

test('a module that fails its hash never reaches the compiler', async () => {
  const worker = await wasmWorker({ moduleSha: '0'.repeat(64) })

  expect((await worker.initialize())?.error).toContain(
    'Release asset mismatch: wasm/engine.wasm.gz',
  )
  expect(worker.fake['moduleBytes']).toBeUndefined()
  expect(worker.names()).not.toContain('runtime-ready')
  expect(
    fallbackStage({ operation: 'initialize', category: 'runtime', lastStage: worker.lastStage() }),
  ).toBe('module-compile')
})

test('a module that does not inflate names the decompression failure', async () => {
  const gzipHeaderThenGarbage = new Uint8Array([0x1f, 0x8b, 0x08, 0, 0, 0, 0, 0, 0, 3, 9, 9, 9, 9])
  const worker = await wasmWorker({ module: gzipHeaderThenGarbage })

  expect((await worker.initialize())?.error).toContain('could not be decompressed')
  expect(worker.names()).not.toContain('runtime-ready')
  expect(
    fallbackStage({ operation: 'initialize', category: 'runtime', lastStage: worker.lastStage() }),
  ).toBe('module-compile')
})

test('a module that does not compile fails before runtime-ready, a module failure', async () => {
  const worker = await wasmWorker({ module: gzipSync(text('not a wasm module')) })

  expect((await worker.initialize())?.error).toContain('CompileError')
  expect(worker.names()).not.toContain('runtime-ready')
  expect(
    fallbackStage({ operation: 'initialize', category: 'runtime', lastStage: worker.lastStage() }),
  ).toBe('module-compile')
})

test('a catalog that fails its check fails after runtime-ready, a catalog failure', async () => {
  const worker = await wasmWorker({ archiveSha: 'f'.repeat(64) })

  expect((await worker.initialize())?.error).toContain('Catalog checksum mismatch: cards.bin')
  expect(worker.names()).toContain('runtime-ready')
  expect(worker.names()).not.toContain('initialized')
  expect(
    fallbackStage({ operation: 'initialize', category: 'runtime', lastStage: worker.lastStage() }),
  ).toBe('catalog-init')
})

test('start passes the AI limit and the engine reports AI expiries', async () => {
  const worker = await wasmWorker()
  await worker.initialize()

  worker.send({
    type: 'start',
    id: 2,
    deck1: 'a',
    deck2: 'b',
    seed: 7,
    matchId: 'm',
    aiTimeoutSeconds: 15,
  })
  expect((await worker.settled(2))?.result).toEqual({ matchId: 'm' })
  expect(worker.calls.find((call) => call[0] === 'start')).toEqual([
    'start',
    'a',
    'b',
    7,
    'm',
    'constructed',
    '',
    '',
    15,
  ])
  ;(worker.fake['host'] as { emit(event: string, value: string): void }).emit(
    'ai-timeout',
    'attack',
  )
  expect(worker.events.at(-1)).toMatchObject({ event: 'ai-timeout', data: 'attack' })
})

test('heartbeats are answered while a long engine call yields between decisions', async () => {
  let finish!: () => void
  const worker = await wasmWorker({
    facade: {
      // An AI turn that yields to the event loop between decisions, as the module must.
      receive: () =>
        new Promise<boolean>((resolve) => {
          finish = () => resolve(true)
        }),
    },
  })
  await worker.initialize()

  worker.send({ type: 'send', id: 3, payload: 'action' })
  await new Promise((resolve) => setTimeout(resolve, 5))
  worker.send({ type: 'heartbeat', nonce: 41 })
  worker.send({ type: 'failure-diagnostic' })

  expect(worker.events.filter((e) => e.event === 'heartbeat')).toEqual([
    expect.objectContaining({ data: { nonce: 41 } }),
  ])
  expect(worker.events.at(-1)).toMatchObject({
    event: 'failure-diagnostic',
    data: { runtime: 'unavailable' },
  })
  expect(worker.names().filter((name) => name === 'reply')).toHaveLength(1)
  finish()
  expect((await worker.settled(3))?.error).toBeUndefined()
})
