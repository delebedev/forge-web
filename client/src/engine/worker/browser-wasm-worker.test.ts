import { expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { createContext, runInContext } from 'node:vm'
import { brotliCompressSync } from 'node:zlib'
import { workerSource } from '../../../../browser-engine/tools/browser-worker-source.mjs'
import { ENGINE_RUNTIME, startStage } from './browser-runtime'
import { STALE_PAGE_REFUSAL, WORKER_PROTOCOL } from './engine-commands'
import type { BrowserFailureStage } from '@shared/observability/analytics'
import { browserFailureDetails } from '@shared/observability/browser-failure-details'

type WorkerEvent = { event: string; data?: unknown }
type FakeEngine = Record<string, (...args: never[]) => unknown>

// The worker as released, compiled once for every test.
const WORKER_SOURCE = workerSource()

const WASM_MAGIC = [0x00, 0x61, 0x73, 0x6d]
const RAW_MODULE = new Uint8Array([...WASM_MAGIC, 1, 0, 0, 0, ...new Array<number>(4096).fill(7)])
const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const text = (value: string) => new TextEncoder().encode(value)
// Bytes on both sides of 0x80, which a text encoding would change.
const ARCHIVE = new Uint8Array([0x00, 0x41, 0x7f, 0x80, 0x9f, 0xc3, 0xff])

// The fake module's loader, shaped like TeaVM's: `load` rejects bytes that are not Wasm, as a
// compiler would, and answers the exports the test controls through `fake.engine`.
const FAKE_LOADER = `
globalThis.TeaVM = {
  wasmGC: {
    async load(bytes, options) {
      if (!(bytes instanceof Uint8Array)) throw new TypeError('expected bytes')
      if (bytes[0] !== 0 || bytes[1] !== 0x61 || bytes[2] !== 0x73 || bytes[3] !== 0x6d) {
        throw new WebAssembly.CompileError('expected magic word 00 61 73 6d')
      }
      fake.moduleBytes = bytes.byteLength
      if (fake.compileHangs) return new Promise(() => {})
      // A slow compile: done once the worker has reported it twice.
      while (fake.compileTicks && fake.compileTicks() < 2) await new Promise((r) => setTimeout(r, 1))
      options?.installImports({ teavm: {}, teavmAsync: {}, teavmDate: {} })
      return { exports: fake.engine, instance: { exports: {} } }
    },
  },
}`

type Fixture = {
  /** The module's content; it is stored brotli-encoded. */
  module?: Uint8Array
  /** The stored module's hash, else its own. */
  moduleSha?: string
  archiveSha?: string
  cardNamesSha?: string
  engine?: FakeEngine
  /** Deliver each asset in chunks of this size. */
  chunkBytes?: number
  /** The release files the browser has from an earlier visit. */
  saved?: string[]
  /** Deliver `.br` assets as stored, as a server that sends no `Content-Encoding: br` does. */
  undecodedDelivery?: boolean
  /**
   * How the network fails the given request of an asset (0 the first): `drop` loses the
   * connection after half the body, `stall` stops sending after half until the request is aborted,
   * `late` holds the headers for 18 s, `pause` holds the second half for 18 s,
   * `dead` never answers, `bad-cache` truncates a cached body, `refuse` fails the request,
   * and a number is the status the server answers.
   */
  network?: (
    path: string,
    request: number,
    cache?: RequestCache,
  ) =>
    | 'drop'
    | 'stall'
    | 'refuse'
    | 'late'
    | 'very-late'
    | 'pause'
    | 'dead'
    | 'bad-cache'
    | number
    | undefined
  /** The loader never settles, as a browser that compiles the module far too slowly. */
  compileHangs?: boolean
  /** The loader settles only after the worker's second compile tick, as a slow compile. */
  compileSlow?: boolean
}

async function wasmWorker(options: Fixture = {}) {
  // The content of each `.br` asset; `files` holds what is stored.
  const contents: Record<string, Uint8Array> = {
    'catalog/card-images.json.br': text(
      '{"0:island":["island.jpg",null],"artist:0:island":["Painter",null]}',
    ),
    'wasm/engine-wasm.wasm.br': options.module ?? RAW_MODULE,
  }
  const files: Record<string, Uint8Array> = {
    'web/engine-wasm-worker.js': text('worker'),
    'wasm/engine-wasm-runtime.js': text(FAKE_LOADER),
    ...Object.fromEntries(
      Object.entries(contents).map(([path, content]) => [
        path,
        new Uint8Array(brotliCompressSync(content)),
      ]),
    ),
    'catalog/cards.bin': ARCHIVE,
    'catalog/card-index.bin': text('index'),
    'catalog/card-names.bin': text('names'),
  }
  files['catalog/manifest.json'] = text(
    JSON.stringify({
      archive: {
        file: 'cards.bin',
        sha256: options.archiveSha ?? sha256(files['catalog/cards.bin']!),
        bytes: 7,
      },
      index: { file: 'card-index.bin', sha256: sha256(files['catalog/card-index.bin']!), bytes: 5 },
      cardNames: {
        file: 'card-names.bin',
        sha256: options.cardNamesSha ?? sha256(files['catalog/card-names.bin']!),
        bytes: 5,
      },
    }),
  )
  const assets = Object.entries(files).map(([path, bytes]) => ({
    path,
    url: `/browser-engine/objects/${path}`,
    bytes: bytes.byteLength,
    sha256:
      path === 'wasm/engine-wasm.wasm.br' ? (options.moduleSha ?? sha256(bytes)) : sha256(bytes),
    ...(contents[path]
      ? {
          contentBytes: contents[path].byteLength,
          contentSha256:
            path === 'wasm/engine-wasm.wasm.br' && options.moduleSha
              ? options.moduleSha
              : sha256(contents[path]),
        }
      : {}),
  }))
  const events: WorkerEvent[] = []
  const preloaded = Promise.withResolvers<WorkerEvent>()
  const transfers: unknown[][] = []
  const calls: unknown[][] = []
  let served = 0
  const requests: Record<string, number> = {}
  // The worker's timers, run at once; `delays` records each one's delay.
  const delays: number[] = []
  const fake: Record<string, unknown> = {
    compileHangs: options.compileHangs ?? false,
    compileTicks: options.compileSlow
      ? () => events.filter((e) => e.event === 'module-compiling').length
      : undefined,
    engine: {
      main: (args: unknown[]) => calls.push(['main', args]),
      setPrintingLookup: (lookup: unknown) => {
        fake['printingLookup'] = lookup
      },
      setListener: (listener: unknown, frames: unknown) => {
        fake['listener'] = listener
        fake['frames'] = frames
      },
      // The module takes a file as an Int8Array.
      addFile: (path: string, bytes: Int8Array) => {
        expect(bytes).toBeInstanceOf(Int8Array)
        fake[path] = Array.from(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength))
        calls.push(['addFile', path, bytes.length])
      },
      removeFile: (path: string) => calls.push(['removeFile', path]),
      failureDiagnostic: () => JSON.stringify({ runtime: 'available', heapUsed: 42 }),
      initialize: async (...args: unknown[]) => {
        calls.push(['initialize', ...args])
        return 'catalog-1'
      },
      start: async (...args: unknown[]) => {
        calls.push(['start', ...args])
        return JSON.stringify({ matchId: args[3] })
      },
      receive: async (payload: unknown, seat: number) => {
        calls.push(['receive', payload, seat])
        return 'true'
      },
      ...options.engine,
    },
  }
  const errorListeners: ((event: { error?: unknown }) => void)[] = []
  const context = createContext({
    fake,
    addEventListener: (_type: string, listener: (event: { error?: unknown }) => void) =>
      errorListeners.push(listener),
    URL: { createObjectURL: () => 'blob:loader', revokeObjectURL() {} },
    crypto,
    TextEncoder,
    TextDecoder,
    Uint8Array,
    Int8Array,
    Blob,
    Response,
    ReadableStream,
    AbortController,
    WebAssembly,
    performance,
    setTimeout: (handler: () => void, ms: number) => {
      delays.push(ms)
      // Downloads use one real ms per simulated second. Compilation has its own test clock.
      return setTimeout(handler, ms === 15_000 ? 15 : ms === 50_000 ? 50 : ms >= 10_000 ? 20 : 0)
    },
    clearTimeout,
    // A 10 s interval ticks every 5 ms, so a compile held for a few ticks still ends quickly.
    setInterval: (handler: () => void, ms: number) => {
      delays.push(ms)
      return setInterval(handler, ms >= 10_000 ? 5 : 0)
    },
    clearInterval,
    postMessage: (event: WorkerEvent, transfer?: unknown[]) => {
      events.push(event)
      transfers.push(transfer ?? [])
      if (event.event === 'preload-result') {
        preloaded.resolve(event)
      }
    },
    fetch: async (url: string, init?: RequestInit) => {
      const asset = assets.find((entry) => entry.url === url)
      if (!asset) {
        return new Response('', { status: 404 })
      }
      if (init?.cache === 'only-if-cached') {
        if (!options.saved?.includes(asset.path)) {
          throw new TypeError('Failed to fetch')
        }
        return new Response('')
      }
      const request = requests[asset.path] ?? 0
      requests[asset.path] = request + 1
      const failure = options.network?.(asset.path, request, init?.cache)
      if (failure === 'refuse') {
        throw new TypeError('Failed to fetch')
      }
      if (typeof failure === 'number') {
        return new Response('', { status: failure })
      }
      const waitForAbort = (abort: () => void) =>
        init?.signal?.addEventListener('abort', abort, { once: true })
      if (failure === 'late' || failure === 'very-late' || failure === 'dead') {
        await new Promise<void>((resolve, reject) => {
          const timer =
            failure !== 'dead' ? setTimeout(resolve, failure === 'late' ? 18 : 60) : undefined
          waitForAbort(() => {
            clearTimeout(timer)
            reject(new DOMException('The operation was aborted.', 'AbortError'))
          })
        })
      }
      // The browser decodes a `.br` asset sent with `Content-Encoding: br`.
      const decoded = !options.undecodedDelivery && contents[asset.path]
      const bytes = decoded || files[asset.path]!
      const size = options.chunkBytes ?? bytes.byteLength
      served += bytes.byteLength
      return new Response(
        new ReadableStream({
          start(controller) {
            const half = failure === 'drop' || failure === 'stall' || failure === 'pause'
            const end = half
              ? bytes.byteLength >> 1
              : bytes.byteLength - Number(failure === 'bad-cache')
            for (let offset = 0; offset < end; offset += size) {
              controller.enqueue(bytes.slice(offset, Math.min(offset + size, end)))
            }
            if (failure === 'drop') {
              controller.error(new TypeError('network error'))
            } else if (failure === 'stall' || failure === 'pause') {
              const timer =
                failure === 'pause'
                  ? setTimeout(() => {
                      controller.enqueue(bytes.slice(end))
                      controller.close()
                    }, 18)
                  : undefined
              waitForAbort(() => {
                clearTimeout(timer)
                controller.error(new DOMException('The operation was aborted.', 'AbortError'))
              })
            } else {
              controller.close()
            }
          },
        }),
        decoded ? { headers: { 'Content-Encoding': 'br' } } : undefined,
      )
    },
  })
  context['importScripts'] = () => runInContext(FAKE_LOADER, context)
  runInContext(await WORKER_SOURCE, context)
  /** An uncaught error in the worker, and the stack its failure diagnostic then carries. */
  const crashedWith = (error: unknown) => {
    errorListeners.forEach((listener) => listener({ error }))
    send({ type: 'failure-diagnostic' })
    return (events.at(-1)!.data as { crashStack?: string }).crashStack
  }
  const send = (command: Record<string, unknown>) => {
    context['command'] = command
    runInContext('onmessage({ data: command })', context)
  }
  const reply = (id: number) =>
    events.find((e) => e.event === 'reply' && (e.data as { id: number }).id === id)?.data as
      { id: number; result?: unknown; error?: string; stalePage?: true; trapped?: true } | undefined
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
        module: 'wasm/engine-wasm.wasm.br',
        loader: 'wasm/engine-wasm-runtime.js',
      },
    },
  }
  const initialize = async (extra: Record<string, unknown> = {}) => {
    send({
      type: 'initialize',
      id: 1,
      generation: 1,
      release,
      protocol: WORKER_PROTOCOL,
      moduleCompileLimitMs: ENGINE_RUNTIME.moduleCompileLimitMs,
      ...extra,
    })
    return settled(1)
  }
  const names = () => events.map((e) => e.event)
  // The host's stage for each worker mark, as `BrowserEngine` records it.
  const stages: Record<string, BrowserFailureStage> = {
    initializing: 'initializing',
    'release-ready': 'release-ready',
    'module-verified': 'module-verified',
    'runtime-ready': 'runtime-ready',
    'facade-ready': 'engine-ready',
  }
  const lastStage = () => stages[[...names()].reverse().find((name) => name in stages)!]!
  const fallback = () =>
    startStage({ operation: 'initialize', category: 'runtime', lastStage: lastStage() })
  const emit = (event: string, data: string) =>
    (fake['listener'] as (event: string, data: string) => void)(event, data)
  const frame = (matchId: string, seat: number, bytes: Int8Array) =>
    (fake['frames'] as (matchId: string, seat: number, bytes: Int8Array) => void)(
      matchId,
      seat,
      bytes,
    )
  return {
    preload: () => {
      const startupAssets = ['catalog/cards.bin']
      send({
        type: 'preload',
        release: {
          ...release,
          runtimes: { wasm: { ...release.runtimes.wasm, startupAssets } },
        },
      })
      return preloaded.promise
    },
    crashedWith,
    events,
    transfers,
    frame,
    calls,
    fake,
    send,
    settled,
    initialize,
    names,
    fallback,
    emit,
    served: () => served,
    requests,
    delays,
    release,
  }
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
    .filter((name) => !['download-progress', 'module-progress', 'engine-files'].includes(name))
  expect(lifecycle).toEqual([
    'worker-online',
    'command-start',
    'initializing',
    'release-ready',
    'module-verified',
    'runtime-ready',
    'facade-ready',
    'catalog-download-start',
    'catalog-assets-ready',
    'initialized',
    'reply',
  ])
  const progress = worker.events.filter((e) => e.event === 'module-progress')
  expect(progress.length).toBeGreaterThan(0)
  const { loadedBytes, totalBytes } = progress.at(-1)!.data as Record<string, number>
  expect(loadedBytes).toBe(totalBytes)
  expect(worker.names().indexOf('module-progress')).toBeLessThan(
    worker.names().indexOf('runtime-ready'),
  )
  expect(worker.fake['moduleBytes']).toBe(RAW_MODULE.byteLength)
  // Every finished body reports the total at once, so the host's count is never short.
  const downloaded = worker.events.filter((e) => e.event === 'download-progress')
  expect((downloaded.at(-1)!.data as { bytes: number }).bytes).toBe(worker.served())
  expect(worker.calls).toEqual([
    ['main', []],
    ['addFile', '/str/cards.bin', 7],
    ['addFile', '/str/card-index.bin', 5],
    ['addFile', '/str/card-names.bin', 5],
    [
      'initialize',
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
  expect(worker.fake['/str/cards.bin']).toEqual(Array.from(ARCHIVE))
})

test('a page of an older message format is refused before any download', async () => {
  const worker = await wasmWorker()
  worker.send({ type: 'initialize', id: 1, generation: 1, release: worker.release })

  const reply = await worker.settled(1)
  expect(reply?.stalePage).toBe(true)
  expect(reply?.error).toContain(STALE_PAGE_REFUSAL)
  expect(worker.served()).toBe(0)
})

test('a card-name index that fails its check leaves the engine to build it', async () => {
  const worker = await wasmWorker({ cardNamesSha: '0'.repeat(64) })

  expect((await worker.initialize())?.result).toBe('catalog-1')
  expect(worker.names()).toContain('card-name-index-unavailable')
  expect(worker.calls.find((call) => call[0] === 'initialize')?.[6]).toBe('')
})

test('a module that fails its hash never reaches the compiler', async () => {
  const worker = await wasmWorker({ moduleSha: '0'.repeat(64) })

  expect((await worker.initialize())?.error).toContain(
    'Release asset mismatch: wasm/engine-wasm.wasm.br',
  )
  expect(worker.fake['moduleBytes']).toBeUndefined()
  expect(worker.names()).not.toContain('runtime-ready')
  expect(worker.fallback()).toBe('module-compile')
})

test('a brotli asset served without its content encoding names the missing header', async () => {
  const worker = await wasmWorker({ undecodedDelivery: true })

  expect((await worker.initialize())?.error).toContain(
    'arrived without Content-Encoding: br: catalog/card-images.json.br',
  )
  expect(worker.names()).not.toContain('runtime-ready')
  worker.send({ type: 'failure-diagnostic' })
  const diagnostic = worker.events.at(-1)!.data as Record<string, unknown>
  expect(diagnostic['initializationResources']).toMatchObject({
    firstFailure: { path: '/catalog/card-images.json.br', kind: 'decode' },
  })
})

test('a module that does not compile fails before runtime-ready, a module failure', async () => {
  const notWasm = new Uint8Array(RAW_MODULE.byteLength).fill(1)
  const worker = await wasmWorker({ module: notWasm })

  expect((await worker.initialize())?.error).toContain('CompileError')
  expect(worker.names()).not.toContain('runtime-ready')
  expect(worker.fallback()).toBe('module-compile')
})

test('a catalog that fails its check fails after runtime-ready, a catalog failure', async () => {
  const worker = await wasmWorker({ archiveSha: 'f'.repeat(64) })

  expect((await worker.initialize())?.error).toContain('Catalog checksum mismatch: cards.bin')
  expect(worker.names()).toContain('runtime-ready')
  expect(worker.names()).not.toContain('initialized')
  expect(worker.fallback()).toBe('catalog-init')
})

test('start passes the AI limit, 0 without one, and the engine reports AI expiries', async () => {
  const worker = await wasmWorker()
  await worker.initialize()

  worker.send({ type: 'start', id: 2, deck1: 'a', deck2: 'b', seed: 7, matchId: 'm' })
  await worker.settled(2)
  worker.send({
    type: 'start',
    id: 3,
    deck1: 'a',
    deck2: 'b',
    seed: 7,
    matchId: 'n',
    aiTimeoutSeconds: 15,
  })
  expect((await worker.settled(3))?.result).toEqual({ matchId: 'n' })
  // A replay passes its recorded AI cuts; an empty list still replays them, with none to make.
  worker.send({
    type: 'start',
    id: 4,
    deck1: 'a',
    deck2: 'b',
    seed: 7,
    matchId: 'o',
    aiCuts: [4, 9],
  })
  await worker.settled(4)
  worker.send({ type: 'start', id: 5, deck1: 'a', deck2: 'b', seed: 7, matchId: 'p', aiCuts: [] })
  await worker.settled(5)
  const table = { type: 'start', deck1: 'a', deck2: 'b', seed: 7 }
  worker.send({ ...table, id: 7, matchId: 'q', people: [1, 2, 4], additionalAiDecks: ['c', 'd'] })
  await worker.settled(7)
  // A friends page opened before seats were listed.
  worker.send({ ...table, id: 8, matchId: 'r', humanVsHuman: true })
  await worker.settled(8)
  worker.send({
    type: 'start',
    id: 6,
    deck1: 'a',
    deck2: 'b',
    seed: 7,
    matchId: 'pod',
    gameType: 'commander',
    additionalAiDecks: ['c', 'd'],
  })
  await worker.settled(6)
  expect(worker.calls.filter((call) => call[0] === 'start')).toEqual([
    ['start', 'a', 'b', 7, 'm', 'constructed', '', '', 0, '1', false, '', '[]'],
    ['start', 'a', 'b', 7, 'n', 'constructed', '', '', 15, '1', false, '', '[]'],
    ['start', 'a', 'b', 7, 'o', 'constructed', '', '', 0, '1', true, '4,9', '[]'],
    ['start', 'a', 'b', 7, 'p', 'constructed', '', '', 0, '1', true, '', '[]'],
    ['start', 'a', 'b', 7, 'q', 'constructed', '', '', 0, '1,2,4', false, '', '["c","d"]'],
    ['start', 'a', 'b', 7, 'r', 'constructed', '', '', 0, '1,2', false, '', '[]'],
    ['start', 'a', 'b', 7, 'pod', 'commander', '', '', 0, '1', false, '', '["c","d"]'],
  ])
  worker.emit('ai-timeout', JSON.stringify({ decision: 'attack', seconds: 15 }))
  expect(worker.events.at(-1)).toMatchObject({
    event: 'ai-timeout',
    data: { decision: 'attack', seconds: 15 },
  })
  worker.emit(
    'contained-fault',
    JSON.stringify({
      card: 'Centaur Courser',
      listing: 'activated abilities',
      exceptionClass: 'E',
      message: null,
    }),
  )
  expect(worker.events.at(-1)).toMatchObject({
    event: 'contained-fault',
    data: { card: 'Centaur Courser', listing: 'activated abilities', matchId: 'pod' },
  })
})

test('frames leave as transferred bytes and a send reaches the module as an Int8Array', async () => {
  const worker = await wasmWorker()
  await worker.initialize()
  const frame = new Int8Array([0, 1, -1])
  worker.frame('n', 2, frame)
  expect(worker.events.at(-1)).toMatchObject({ event: 'frame', data: { matchId: 'n', seat: 2 } })
  const payload = (worker.events.at(-1)!.data as { payload: Uint8Array }).payload
  expect(payload).toBeInstanceOf(Uint8Array)
  expect([...payload]).toEqual([0, 1, 255])
  expect(worker.transfers.at(-1)).toEqual([frame.buffer])

  const bytes = new Uint8Array([9, 8, 7, 200]).subarray(1)
  worker.send({ type: 'send', seat: 2, id: 2, payload: bytes })
  expect((await worker.settled(2))?.error).toBeUndefined()
  const received = worker.calls.find((call) => call[0] === 'receive')![1] as Int8Array
  expect(received).toBeInstanceOf(Int8Array)
  expect([...received]).toEqual([8, 7, -56])
  expect(received.buffer).toBe(bytes.buffer)
  expect(worker.calls.find((call) => call[0] === 'receive')![2]).toBe(2)
})

test('each command calls its module export with its arguments and reads its answer', async () => {
  // Every export records its call and answers per the table: JSON, text, or "ok".
  const answers: Record<string, string> = {
    // The random stream's position when the message arrived.
    receive: '17',
    liveAiClock: 'ok',
    randomPosition: '23',
    receiveSilently: 'ok',
    detachSeat: 'ok',
    metadata: JSON.stringify({
      7: { name: 'Island' },
      8: { name: 'Elf Token', tokenScript: 'g_1_1_elf_warrior' },
    }),
    decklist: '{"cards":1}',
    validatePuzzle: '{"valid":true}',
    advice: '{"hint":"attack"}',
    draft: '{"pack":1}',
    draftPod: '[{"seat":2}]',
    draftComplete: '{"deck":1}',
    sealed: '{"pool":1}',
    memory: '{"heapUsed":5}',
    close: 'ok',
  }
  const calls: unknown[][] = []
  const engine = Object.fromEntries(
    Object.entries(answers).map(([name, answer]) => [
      name,
      async (...args: unknown[]) => {
        calls.push([name, ...args.map((arg) => (arg instanceof Int8Array ? [...arg] : arg))])
        return answer
      },
    ]),
  )
  const worker = await wasmWorker({ engine })
  await worker.initialize()
  const cases: [Record<string, unknown>, unknown[], unknown][] = [
    [{ type: 'send', seat: 1, payload: new Uint8Array([1, 2]) }, ['receive', [1, 2], 1], '17'],
    [
      { type: 'send', seat: 1, payload: new Uint8Array([3]), silent: true },
      ['receiveSilently', [3]],
      'ok',
    ],
    [{ type: 'live-ai-clock' }, ['liveAiClock'], 'ok'],
    [{ type: 'random-position' }, ['randomPosition'], '23'],
    [
      { type: 'metadata', ids: [7, 8] },
      ['metadata', '7,8'],
      {
        7: { name: 'Island', imageUrl: 'island.jpg', artist: 'Painter' },
        8: { name: 'Elf Token', imageUrl: null },
      },
    ],
    [
      { type: 'decklist', text: '1 Island', gameType: 'limited', import: true },
      ['decklist', '1 Island', 'limited', true],
      { cards: 1 },
    ],
    [
      { type: 'decklist', text: '1 Island', import: false },
      ['decklist', '1 Island', '', false],
      { cards: 1 },
    ],
    [{ type: 'validate-puzzle', text: 'p' }, ['validatePuzzle', 'p'], { valid: true }],
    [{ type: 'detach-guest' }, ['detachSeat', 2], undefined],
    [{ type: 'detach-guest', seat: 4 }, ['detachSeat', 4], undefined],
    [{ type: 'advice' }, ['advice', 1], { hint: 'attack' }],
    [{ type: 'advice', seat: 3 }, ['advice', 3], { hint: 'attack' }],
    [{ type: 'draft', request: { a: 1 } }, ['draft', '{"a":1}'], { pack: 1 }],
    [{ type: 'draft-pod', request: { a: 1 } }, ['draftPod', '{"a":1}'], [{ seat: 2 }]],
    [{ type: 'draft-complete', request: { b: 2 } }, ['draftComplete', '{"b":2}'], { deck: 1 }],
    [{ type: 'sealed', request: { c: 3 } }, ['sealed', '{"c":3}'], { pool: 1 }],
    [{ type: 'memory' }, ['memory'], { heapUsed: 5, memoryMeasurementAvailable: true }],
    [{ type: 'close' }, ['close'], undefined],
  ]
  let id = 2
  for (const [message, call, result] of cases) {
    worker.send({ ...message, id })
    const reply = await worker.settled(id++)
    expect(reply?.error).toBeUndefined()
    expect(reply?.result).toEqual(result)
    expect(calls.at(-1)).toEqual(call)
  }
  expect(worker.names()).toContain('memory')
})

test('a failed command reports the engine error; a trap fails every later command', async () => {
  let outcome: 'reported' | 'trap' = 'reported'
  const worker = await wasmWorker({
    engine: {
      receive: async () => {
        if (outcome === 'trap') {
          throw new WebAssembly.RuntimeError('unreachable')
        }
        worker.emit('error', 'java.lang.IllegalStateException: bad action')
        return ''
      },
    },
  })
  await worker.initialize()

  worker.send({ type: 'send', seat: 1, id: 2, payload: new Uint8Array([1]) })
  const refused = await worker.settled(2)
  expect(refused?.error).toBe('java.lang.IllegalStateException: bad action')
  expect(refused?.trapped).toBeUndefined()
  outcome = 'trap'
  worker.send({ type: 'send', seat: 1, id: 3, payload: new Uint8Array([1]) })
  const crashed = await worker.settled(3)
  expect(crashed?.error).toContain('RuntimeError: unreachable')
  expect(crashed?.trapped).toBe(true)
  worker.send({ type: 'start', id: 4, deck1: 'a', deck2: 'b', matchId: 'm' })
  expect((await worker.settled(4))?.error).toContain('RuntimeError: unreachable')
  expect(worker.calls.filter((call) => call[0] === 'start')).toEqual([])
})

test('heartbeats and failure diagnostics bypass a long engine call', async () => {
  let finish!: () => void
  const worker = await wasmWorker({
    engine: {
      // An AI turn whose promise resolves in a later task, as the module's commands do.
      receive: () =>
        new Promise<string>((resolve) => {
          finish = () => resolve('true')
        }),
    },
  })
  await worker.initialize()

  worker.send({ type: 'send', seat: 1, id: 3, payload: new Uint8Array([1]) })
  await new Promise((resolve) => setTimeout(resolve, 5))
  worker.send({ type: 'heartbeat', nonce: 41 })
  worker.send({ type: 'failure-diagnostic' })

  expect(worker.events.filter((e) => e.event === 'heartbeat')).toEqual([
    expect.objectContaining({ data: { nonce: 41 } }),
  ])
  expect(worker.events.at(-1)).toMatchObject({
    event: 'failure-diagnostic',
    data: { runtime: 'available', heapUsed: 42 },
  })
  expect(worker.names().filter((name) => name === 'reply')).toHaveLength(1)
  finish()
  expect((await worker.settled(3))?.error).toBeUndefined()
})

async function started(worker: Awaited<ReturnType<typeof wasmWorker>>, id: number) {
  const begun = () =>
    worker.events.some((e) => e.event === 'command-start' && (e.data as { id: number }).id === id)
  for (let i = 0; i < 200 && !begun(); i++) {
    await new Promise((resolve) => setTimeout(resolve, 1))
  }
}

test('metadata is answered while an AI turn holds the queue, but waits for the catalog', async () => {
  let finish!: () => void
  const worker = await wasmWorker({
    engine: {
      receive: () =>
        new Promise<string>((resolve) => {
          finish = () => resolve('true')
        }),
      metadata: async () => JSON.stringify({ 7: { name: 'Island' } }),
    },
  })
  // While the catalog installs, metadata queues behind initialize.
  const initialized = worker.initialize()
  worker.send({ type: 'metadata', id: 2, ids: [7] })
  await initialized
  expect((await worker.settled(2))?.error).toBeUndefined()

  worker.send({ type: 'send', seat: 1, id: 3, payload: new Uint8Array([1]) })
  await started(worker, 3)
  worker.send({ type: 'metadata', id: 4, ids: [7] })
  const island = { 7: { name: 'Island', imageUrl: 'island.jpg', artist: 'Painter' } }
  expect((await worker.settled(4))?.result).toEqual(island)
  const ids = (event: string) =>
    worker.events.filter((e) => e.event === event).map((e) => (e.data as { id: number }).id)
  expect(ids('command-start')).toEqual([1, 3])
  expect(ids('metadata-start')).toEqual([2, 4])
  expect(ids('reply')).not.toContain(3)
  finish()
  expect((await worker.settled(3))?.error).toBeUndefined()

  // Metadata owns its own lane even when the gameplay queue is idle.
  worker.send({ type: 'metadata', id: 5, ids: [7] })
  expect((await worker.settled(5))?.result).toEqual(island)
  expect(ids('command-start')).toEqual([1, 3])
  expect(ids('metadata-start')).toEqual([2, 4, 5])
})

test('a started lookup can outlive the next play without blocking it', async () => {
  let finish!: () => void
  let answer!: () => void
  let plays = 0
  const worker = await wasmWorker({
    engine: {
      receive: () =>
        ++plays === 1
          ? new Promise<string>((resolve) => {
              finish = () => resolve('true')
            })
          : Promise.resolve('true'),
      metadata: () =>
        new Promise<string>((resolve) => {
          answer = () => resolve(JSON.stringify({ 7: { name: 'Island' } }))
        }),
    },
  })
  await worker.initialize()

  worker.send({ type: 'send', seat: 1, id: 3, payload: new Uint8Array([1]) })
  await started(worker, 3)
  worker.send({ type: 'metadata', id: 4, ids: [7] })
  worker.send({ type: 'metadata', id: 6, ids: [8] })
  worker.send({ type: 'metadata-cancel', id: 6 })
  worker.send({ type: 'send', seat: 1, id: 5, payload: new Uint8Array([2]) })
  finish()
  await worker.settled(3)
  expect(await worker.settled(5)).toMatchObject({ id: 5 })
  expect(plays).toBe(2)
  answer()
  await worker.settled(4)
  const order = worker.events
    .filter((e) => ['command-start', 'metadata-start', 'reply'].includes(e.event))
    .map((e) => `${e.event} ${(e.data as { id: number }).id}`)
  expect(order.slice(-6)).toEqual([
    'command-start 3',
    'metadata-start 4',
    'reply 3',
    'command-start 5',
    'reply 5',
    'reply 4',
  ])
})

test('a metadata failure during a send keeps each engine error with its own command', async () => {
  let finish!: () => void
  let plays = 0
  const worker = await wasmWorker({
    engine: {
      receive: () => {
        if (++plays > 1) {
          return Promise.resolve('true')
        }
        worker.emit('error', 'send stack')
        return new Promise<string>((resolve) => {
          finish = () => resolve('')
        })
      },
      metadata: async () => {
        worker.emit('error', 'metadata stack')
        return ''
      },
    },
  })
  await worker.initialize()

  worker.send({ type: 'send', seat: 1, id: 3, payload: new Uint8Array([1]) })
  await started(worker, 3)
  worker.send({ type: 'metadata', id: 4, ids: [7] })
  expect((await worker.settled(4))?.error).toContain('Engine metadata failed')
  finish()
  expect((await worker.settled(3))?.error).toBe('send stack')
  worker.send({ type: 'send', seat: 1, id: 5, payload: new Uint8Array([2]) })
  expect(await worker.settled(5)).toMatchObject({ id: 5 })
  expect((await worker.settled(5))?.error).toBeUndefined()
})

test.each([false, true])(
  'a metadata trap retires the module (old match closed=%s)',
  async (closed) => {
    let trap!: () => void
    const worker = await wasmWorker({
      engine: {
        close: async () => 'true',
        metadata: () =>
          new Promise((_, reject) => {
            trap = () => reject(new WebAssembly.RuntimeError('unreachable'))
          }),
      },
    })
    await worker.initialize()
    worker.send({ type: 'start', id: 2, deck1: 'a', deck2: 'b', matchId: 'm' })
    await worker.settled(2)
    worker.send({ type: 'metadata', id: 3, ids: [7] })
    if (closed) {
      worker.send({ type: 'close', id: 4 })
      expect(await worker.settled(4)).toMatchObject({ id: 4 })
      expect((await worker.settled(4))?.error).toBeUndefined()
    }
    trap()
    expect((await worker.settled(3))?.error).toContain('RuntimeError: unreachable')
    expect(worker.events).toContainEqual(
      expect.objectContaining({
        event: 'runtime-trap',
        data: expect.stringContaining('RuntimeError: unreachable'),
      }),
    )
    // An older page understands match-error, not the worker-level event.
    const matchError = worker.events.find(({ event }) => event === 'match-error')
    if (closed) {
      expect(matchError).toBeUndefined()
    } else {
      expect(matchError?.data).toContain('["m","RuntimeError: unreachable')
    }
  },
)

test('a snapshot refused during a lookup can be taken after it answers', async () => {
  let answer!: () => void
  const worker = await wasmWorker({
    engine: {
      holdClock: () => {},
      keepImageBase: () => '',
      saveImage: () => '',
      metadata: () =>
        new Promise<string>((resolve) => {
          answer = () => resolve('{}')
        }),
    } as FakeEngine,
  })
  await worker.initialize({ images: true })
  worker.send({ type: 'metadata', id: 2, ids: [7] })
  worker.send({ type: 'save-image', id: 3 })
  expect((await worker.settled(3))?.result).toEqual({
    refused: 'The catalog is still answering a lookup',
  })
  answer()
  await worker.settled(2)
  worker.send({ type: 'save-image', id: 4 })
  expect((await worker.settled(4))?.result).toHaveProperty('image')
})

test('a module that cannot answer a diagnostic reports it unavailable', async () => {
  const worker = await wasmWorker({
    engine: {
      failureDiagnostic: () => {
        throw new WebAssembly.RuntimeError('unreachable')
      },
    },
  })
  await worker.initialize()

  worker.send({ type: 'failure-diagnostic' })
  expect(worker.events.at(-1)).toMatchObject({
    event: 'failure-diagnostic',
    data: { runtime: 'unavailable' },
  })
})

test('a command answering an empty string or nothing has failed', async () => {
  let answer: unknown = false
  const worker = await wasmWorker({ engine: { receive: async () => answer } })
  await worker.initialize()

  for (const [id, value] of [
    [2, false],
    [3, null],
    [4, undefined],
    [5, ''],
  ] as const) {
    answer = value
    worker.send({ type: 'send', seat: 1, id, payload: new Uint8Array([1]) })
    expect((await worker.settled(id))?.error).toContain('Game action failed')
  }
  answer = 'ok'
  worker.send({ type: 'send', seat: 1, id: 6, payload: new Uint8Array([1]) })
  expect((await worker.settled(6))?.error).toBeUndefined()
})

test('module progress is throttled and ends with the whole module', async () => {
  // Many small chunks, as a slow connection delivers them.
  const worker = await wasmWorker({ chunkBytes: 2 })
  await worker.initialize()

  const progress = worker.events.filter((e) => e.event === 'module-progress')
  expect(RAW_MODULE.byteLength / 2).toBeGreaterThan(10)
  expect(progress.length).toBeLessThanOrEqual(2)
  expect(progress.at(-1)!.data).toEqual({
    loadedBytes: RAW_MODULE.byteLength,
    totalBytes: RAW_MODULE.byteLength,
  })
})

test('module progress counts decoded bytes against the decoded size, not the encoded one', async () => {
  // Chunks smaller than the stored size, so the first report comes before loading passes it.
  const stored = brotliCompressSync(RAW_MODULE).byteLength
  expect(stored).toBeGreaterThan(8)
  expect(stored).toBeLessThan(RAW_MODULE.byteLength)
  const worker = await wasmWorker({ chunkBytes: 8 })

  expect((await worker.initialize())?.result).toBe('catalog-1')
  const progress = worker.events.filter((e) => e.event === 'module-progress')
  expect(progress.at(-1)!.data).toEqual({
    loadedBytes: RAW_MODULE.byteLength,
    totalBytes: RAW_MODULE.byteLength,
  })
  // The total is the decoded size from the first event, so the share never goes backwards.
  for (const { data } of progress) {
    expect((data as Record<string, number>)['totalBytes']).toBe(RAW_MODULE.byteLength)
  }
})

test('an AI expiry names the match the engine was running, also during start', async () => {
  const worker = await wasmWorker({
    engine: {
      start: async (...args: unknown[]) => {
        worker.emit('ai-timeout', JSON.stringify({ decision: 'mulligan', seconds: 15 }))
        return JSON.stringify({ matchId: args[3] })
      },
    },
  })
  await worker.initialize()

  worker.send({ type: 'start', id: 2, deck1: 'a', deck2: 'b', matchId: 'm', aiTimeoutSeconds: 15 })
  await worker.settled(2)
  worker.emit('ai-timeout', JSON.stringify({ decision: 'attack', seconds: 15 }))
  expect(worker.events.filter((e) => e.event === 'ai-timeout').map((e) => e.data)).toEqual([
    { decision: 'mulligan', seconds: 15, matchId: 'm' },
    { decision: 'attack', seconds: 15, matchId: 'm' },
  ])
})

test('release downloads count as download progress', async () => {
  const worker = await wasmWorker({ chunkBytes: 512 })
  await worker.initialize()
  const progress = worker.events.filter((e) => e.event === 'download-progress')
  expect(progress.length).toBeGreaterThan(0)
  expect((progress[0]!.data as { bytes: number }).bytes).toBeGreaterThan(0)
})

test("a failed start's diagnostic names its first failed asset and nothing private", async () => {
  const worker = await wasmWorker({ moduleSha: '0'.repeat(64) })
  expect((await worker.initialize())?.error).toContain('Release asset mismatch')
  expect(worker.requests['wasm/engine-wasm.wasm.br']).toBe(2)
  worker.send({ type: 'failure-diagnostic' })
  const diagnostic = worker.events.at(-1)!.data as Record<string, unknown>
  expect(diagnostic['initializationResources']).toMatchObject({
    started: 4,
    completed: 3,
    firstFailure: { path: '/wasm/engine-wasm.wasm.br', kind: 'integrity' },
  })
})

test('a failed command names the thrown class whether or not the stack repeats it', async () => {
  const stacks = {
    chromium: 'TypeError: Failed to fetch\n    at advice (worker.js:1:2)',
    gecko: 'advice@worker.js:1:2\n',
    empty: '',
  }
  for (const [engine, stack] of Object.entries(stacks)) {
    const worker = await wasmWorker({
      engine: {
        advice: async () => {
          throw Object.assign(new TypeError('Failed to fetch'), { stack })
        },
      },
    })
    await worker.initialize()
    worker.send({ type: 'advice', id: 2 })
    const error = String((await worker.settled(2))?.error)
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

test('the worker says whether the browser had the engine and catalog saved, and asks without a download', async () => {
  const [engine, catalog] = ['wasm/engine-wasm.wasm.br', 'catalog/cards.bin'] as const
  for (const [files, saved] of [
    [[engine, catalog], true],
    [[engine], false],
    [[catalog], false],
  ] as const) {
    const worker = await wasmWorker({ saved: [...files] })
    expect((await worker.initialize())?.result).toBe('catalog-1')
    expect(worker.events.find((e) => e.event === 'engine-files')?.data).toEqual({ saved })
    expect(worker.requests[engine]).toBe(1)
    expect(worker.requests[catalog]).toBe(1)
  }
})

test('a download the network drops or refuses is fetched again after a pause', async () => {
  const worker = await wasmWorker({
    network: (path, request) =>
      path === 'catalog/cards.bin' ? (['drop', 'refuse'] as const)[request] : undefined,
  })
  expect((await worker.initialize())?.result).toBe('catalog-1')
  expect(worker.requests['catalog/cards.bin']).toBe(3)
  expect(worker.events.filter((e) => e.event === 'asset-retry').map((e) => e.data)).toEqual([
    { path: 'catalog/cards.bin', attempt: 1, kind: 'fetch' },
    { path: 'catalog/cards.bin', attempt: 2, kind: 'fetch' },
  ])
  expect(worker.delays).toContain(1_000)
  expect(worker.delays).toContain(4_000)
  // The archive the engine receives is whole, not a dropped attempt's half.
  expect(worker.fake['/str/cards.bin']).toEqual(Array.from(ARCHIVE))
})

const archivePath = 'catalog/cards.bin'
const waits = (worker: Awaited<ReturnType<typeof wasmWorker>>) =>
  worker.events.filter(({ event }) => event === 'asset-wait').map(({ data }) => data)

for (const interruption of ['late', 'pause'] as const) {
  test(`a download that is ${interruption} for 18 seconds completes without a second request`, async () => {
    const worker = await wasmWorker({
      network: (path) => (path === archivePath ? interruption : undefined),
    })
    expect((await worker.initialize())?.result).toBe('catalog-1')
    expect(worker.requests[archivePath]).toBe(1)
    expect(waits(worker)).toEqual([{ state: 'waiting' }, { state: 'resumed' }])
    expect(worker.fake['/str/cards.bin']).toEqual(Array.from(ARCHIVE))
  })
}

for (const [network, state, received] of [
  ['dead', 'no-data', 0],
  ['stall', 'interrupted', 3],
] as const) {
  test(`a ${network} download fails once, before the host deadline`, async () => {
    const worker = await wasmWorker({
      network: (path) => (path === archivePath ? network : undefined),
    })
    expect(await worker.initialize()).toMatchObject({ stalled: true, downloadFailed: true })
    expect(worker.requests[archivePath]).toBe(1)
    expect(waits(worker)).toEqual([{ state: 'waiting' }, { state }])
    expect(worker.delays).toContain(50_000)
    expect(50_000).toBeLessThan(ENGINE_RUNTIME.initializationTimeoutMs)
    worker.send({ type: 'failure-diagnostic' })
    expect(worker.events.at(-1)!.data).toMatchObject({
      initializationResources: {
        retried: 0,
        firstFailure: { path: `/${archivePath}`, kind: 'stall', received },
      },
    })
  })
}

test('initialization takes over the preload already in flight', async () => {
  const worker = await wasmWorker({
    network: (path) => (path === archivePath ? 'late' : undefined),
  })
  void worker.preload()
  await Promise.resolve()
  expect(worker.requests[archivePath]).toBe(1)
  expect((await worker.initialize())?.result).toBe('catalog-1')
  expect(worker.requests[archivePath]).toBe(1)
})

test('starting partway through a quiet preload keeps its request and gets a fresh idle window', async () => {
  const worker = await wasmWorker({
    network: (path) => (path === archivePath ? 'very-late' : undefined),
  })
  void worker.preload()
  // On the scaled test clock the file answers at 60 s, after the preload's 50 s deadline.
  await new Promise((resolve) => setTimeout(resolve, 30))
  expect((await worker.initialize())?.result).toBe('catalog-1')
  expect(worker.requests[archivePath]).toBe(1)
  expect(waits(worker)).toEqual([{ state: 'waiting' }, { state: 'resumed' }])
})

test('initialization takes verified preload bytes even without HTTP cache', async () => {
  const worker = await wasmWorker()
  expect((await worker.preload()).data).toEqual({ status: 'complete', bytes: ARCHIVE.byteLength })
  expect((await worker.initialize())?.result).toBe('catalog-1')
  expect(worker.requests[archivePath]).toBe(1)
})

test('a damaged cache entry is replaced by one verified fetch past the cache', async () => {
  const modes: (RequestCache | undefined)[] = []
  const worker = await wasmWorker({
    network: (path, _request, cache) => {
      if (path === archivePath) {
        modes.push(cache)
        return cache === 'reload' ? undefined : 'bad-cache'
      }
      return undefined
    },
  })
  expect((await worker.initialize())?.result).toBe('catalog-1')
  expect(modes).toEqual(['default', 'reload'])
  expect(worker.fake['/str/cards.bin']).toEqual(Array.from(ARCHIVE))
})

test('a transient error during cache repair retries past the cache, not against the bad copy', async () => {
  const modes: (RequestCache | undefined)[] = []
  const worker = await wasmWorker({
    network: (path, request, cache) => {
      if (path !== archivePath) {
        return undefined
      }
      modes.push(cache)
      return cache !== 'reload' ? 'bad-cache' : request === 1 ? 503 : undefined
    },
  })
  expect((await worker.initialize())?.result).toBe('catalog-1')
  expect(modes).toEqual(['default', 'reload', 'reload'])
})

test('a page from before the compile limit still starts; a page of another protocol is refused', async () => {
  const older = await wasmWorker()
  expect((await older.initialize({ moduleCompileLimitMs: undefined }))?.result).toBe('catalog-1')
  expect(older.names()).toContain('runtime-ready')
  const stale = await wasmWorker()
  const refusal = await stale.initialize({ protocol: WORKER_PROTOCOL - 1 })
  expect(refusal?.stalePage).toBe(true)
  expect(refusal?.error).toContain(STALE_PAGE_REFUSAL)
  expect(stale.names()).not.toContain('release-ready')
})

test('a slow compile reports itself until it finishes, and runtime-ready says how long it took', async () => {
  const worker = await wasmWorker({ compileSlow: true })
  expect((await worker.initialize())?.error).toBeUndefined()
  const names = worker.names()
  const ticks = worker.events.filter((e) => e.event === 'module-compiling')
  expect(ticks.length).toBeGreaterThanOrEqual(2)
  expect(names.indexOf('module-verified')).toBeLessThan(names.indexOf('module-compiling'))
  expect(names.lastIndexOf('module-compiling')).toBeLessThan(names.indexOf('runtime-ready'))
  expect(typeof (ticks[0]!.data as { elapsedMs: unknown }).elapsedMs).toBe('number')
  expect(worker.delays).toContain(10_000)
  const ready = worker.events.find((e) => e.event === 'runtime-ready')!.data as {
    compileMs: number
  }
  expect(Number.isSafeInteger(ready.compileMs)).toBe(true)
  // The ticks stop with the compile.
  const count = ticks.length
  await new Promise((resolve) => setTimeout(resolve, 30))
  expect(worker.events.filter((e) => e.event === 'module-compiling')).toHaveLength(count)
})

test('a module the browser does not compile in time fails the start, naming the cause', async () => {
  const worker = await wasmWorker({ compileHangs: true })
  const reply = (await worker.initialize()) as { error?: string; compileTimedOut?: boolean }
  expect(reply.error?.split('\n', 1)[0]).toBe(
    'Error: This browser did not prepare the game engine within 4 minutes, so games cannot ' +
      'start in it on this device. Try another browser, such as Chrome.',
  )
  // The host classifies the failure and does not restart it.
  expect(reply.compileTimedOut).toBe(true)
  expect(worker.names()).not.toContain('runtime-ready')
  expect(worker.fallback()).toBe('module-compile')
  expect(worker.delays).toContain(ENGINE_RUNTIME.moduleCompileLimitMs!)
  worker.send({ type: 'failure-diagnostic' })
  const diagnostic = worker.events.at(-1)!.data as Record<string, unknown>
  expect(diagnostic['initializationResources']).toMatchObject({ started: 4, completed: 4 })

  // The worker takes the limit the host passes.
  const shorter = await wasmWorker({ compileHangs: true })
  const short = (await shorter.initialize({ moduleCompileLimitMs: 120_000 })) as { error?: string }
  expect(short.error).toContain('within 2 minutes')
  expect(shorter.delays).toContain(120_000)
  expect(shorter.delays).not.toContain(ENGINE_RUNTIME.moduleCompileLimitMs!)

  // A page from before the limit existed sends none and gets ENGINE_RUNTIME's.
  const older = await wasmWorker({ compileHangs: true })
  const fallback = (await older.initialize({ moduleCompileLimitMs: undefined })) as {
    compileTimedOut?: boolean
  }
  expect(fallback.compileTimedOut).toBe(true)
  expect(older.delays).toContain(ENGINE_RUNTIME.moduleCompileLimitMs!)
})

test('an answer a retry cannot cure fails at once; a server error is retried', async () => {
  const missing = await wasmWorker({
    network: (path) => (path === 'catalog/cards.bin' ? 404 : undefined),
  })
  expect((await missing.initialize())?.error).toContain(
    'Asset download failed: catalog/cards.bin (404)',
  )
  expect(missing.requests['catalog/cards.bin']).toBe(1)

  const busy = await wasmWorker({
    network: (path, request) => (path === 'catalog/cards.bin' && request === 0 ? 503 : undefined),
  })
  expect((await busy.initialize())?.result).toBe('catalog-1')
  expect(busy.events.find((e) => e.event === 'asset-retry')?.data).toEqual({
    path: 'catalog/cards.bin',
    attempt: 1,
    kind: 'http',
    status: 503,
  })
})

test('a download the network fails three times fails the start without marking it stalled', async () => {
  const refused = await wasmWorker({
    network: (path) => (path === 'catalog/cards.bin' ? 'refuse' : undefined),
  })
  const reply = (await refused.initialize()) as { error?: string; stalled?: boolean }
  expect(reply.error?.split('\n', 1)[0]).toBe('Error: Asset download failed: catalog/cards.bin')
  expect(reply.stalled).toBeUndefined()
  expect(refused.requests['catalog/cards.bin']).toBe(3)

  const busy = await wasmWorker({
    network: (path) => (path === 'catalog/cards.bin' ? 503 : undefined),
  })
  expect((await busy.initialize())?.error).toContain(
    'Asset download failed: catalog/cards.bin (503)',
  )
  expect(busy.requests['catalog/cards.bin']).toBe(3)
})

test('a long crash stack keeps its first and last frames, without the message or URLs', async () => {
  const worker = await wasmWorker()
  const frames = Array.from(
    { length: 100 },
    (_, i) => `    at f${i} (https://forge.example/objects/abc/engine-wasm-runtime.js:1:${i})`,
  )
  const lines = worker
    .crashedWith({ stack: ['RangeError: Grizzly Bears', ...frames].join('\n') })!
    .split('\n')
  expect(lines).toHaveLength(46)
  expect(lines[0]).toBe('at f0 (engine-wasm-runtime.js:1:0)')
  expect(lines[30]).toBe('… 55 frames')
  expect(lines.at(-1)).toBe('at f99 (engine-wasm-runtime.js:1:99)')
})

test('a crash stack in the WebKit format keeps its frames without URL paths', async () => {
  const worker = await wasmWorker()
  const stack = [
    'dive@https://forge.example/objects/abc/engine-wasm-runtime.js:1:2',
    '@blob:https://forge.example/1234:3:4',
    'forEach@[native code]',
  ].join('\n')
  expect(worker.crashedWith({ stack })).toBe(
    'dive@engine-wasm-runtime.js:1:2\n@1234:3:4\nforEach@[native code]',
  )
})

test('a crash stack that cannot be read leaves the diagnostic as it was', async () => {
  const worker = await wasmWorker()
  const unreadable = {
    get stack(): string {
      throw new Error('no stack')
    },
  }
  expect(worker.crashedWith(unreadable)).toBeUndefined()
  expect(worker.events.at(-1)).toMatchObject({
    event: 'failure-diagnostic',
    data: { runtime: 'unavailable' },
  })
})

test('only pages that scope guest metadata can register selected printings', async () => {
  const old = await wasmWorker()
  await old.initialize()
  expect(old.fake['printingLookup']).toBeUndefined()
  const current = await wasmWorker()
  await current.initialize({ scopedGuestPrintings: true })
  expect(typeof current.fake['printingLookup']).toBe('function')
})

test('an engine started for images hands one over and goes on from one before anything else ran', async () => {
  const images = (extra: Partial<FakeEngine> = {}) =>
    wasmWorker({
      engine: {
        holdClock: () => {},
        keepImageBase: () => '',
        saveImage: (write: (stream: number, bytes: Int8Array) => void) => {
          write(0, new Int8Array([1, 2]))
          write(1, new Int8Array([3]))
          return ''
        },
        loadImage: () => 0,
        replayAiCuts: async () => 'ok',
        ...extra,
      } as FakeEngine,
    })
  const first = await images()
  await first.initialize({ images: true })
  first.send({ type: 'start', id: 2, matchId: 'match-1' })
  await first.settled(2)
  first.send({ type: 'save-image', id: 3 })
  const { image } = (await first.settled(3))!.result as { image: Uint8Array }
  expect([...image.slice(4)]).toEqual([2, 0, 0, 0, 1, 2, 3])
  expect(first.transfers.at(-1)).toEqual([image.buffer])
  // A used engine is not what the copy was taken against.
  first.send({ type: 'load-image', id: 4, image, matchId: 'match-1' })
  expect((await first.settled(4))?.error).toContain('fresh engine')

  const read: number[][] = []
  const second = await images({
    loadImage: (take: (stream: number) => Int8Array | null) => {
      for (const stream of [0, 1]) {
        for (let piece = take(stream); piece; piece = take(stream)) {
          read.push([stream, ...piece])
        }
      }
    },
  } as Partial<FakeEngine>)
  await second.initialize({ images: true })
  second.send({ type: 'load-image', id: 2, image, matchId: 'match-1', aiCuts: [4, 9] })
  expect((await second.settled(2))?.result).toEqual({ matchId: 'match-1' })
  expect(read).toEqual([
    [0, 1, 2],
    [1, 3],
  ])
})

test('an engine that cannot be copied says why and plays on; one started without images refuses', async () => {
  const worker = await wasmWorker({
    engine: {
      holdClock: () => {},
      keepImageBase: () => '',
      saveImage: () => 'a JS object is held by field 5',
    } as FakeEngine,
  })
  await worker.initialize({ images: true })
  worker.send({ type: 'save-image', id: 2 })
  expect((await worker.settled(2))?.result).toEqual({
    refused: expect.stringContaining('a JS object is held by field 5'),
  })
  worker.send({ type: 'send', id: 3, payload: new Uint8Array([1]), seat: 1 })
  expect((await worker.settled(3))?.error).toBeUndefined()

  const broken = await wasmWorker({
    engine: {
      holdClock: () => {},
      keepImageBase: () => '',
      saveImage: () => {
        throw new WebAssembly.RuntimeError('unreachable')
      },
    } as FakeEngine,
  })
  await broken.initialize({ images: true })
  broken.send({ type: 'save-image', id: 2 })
  expect(await broken.settled(2)).toMatchObject({
    error: expect.stringContaining('unreachable'),
    trapped: true,
  })
  broken.send({ type: 'send', id: 3, payload: new Uint8Array([1]), seat: 1 })
  expect((await broken.settled(3))?.error).toContain('unreachable')

  const plain = await wasmWorker()
  await plain.initialize()
  plain.send({ type: 'save-image', id: 2 })
  expect((await plain.settled(2))?.result).toEqual({
    refused: 'The engine started without images',
  })
})
