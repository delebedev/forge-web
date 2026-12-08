// The engine worker, released as one classic script (`web/engine-wasm-worker.js`). Its protocol:
// the command queue, `command-start` and one `reply` per command, heartbeat, failure
// diagnostics, release asset downloads checked against the manifest, the catalog install and
// card metadata; the commands themselves are in `engine-commands.ts`. See
// `browser-engine/README.md` for the contract.
//
// The manifest's `runtimes.wasm` entry names the module (`module`, gzip-compressed) and its
// loader script (`loader`). Both are checked against the manifest like every release asset.
// `releaseAsset` inflates the module into one buffer of the manifest's size and lets go of the
// compressed bytes, so the worker holds at most the compressed module and one uncompressed copy,
// and it drops its reference to that copy once the module is loaded.

import type { BrowserRelease } from '../browser-release'
import {
  ENGINE_COMMANDS,
  WORKER_PROTOCOL,
  type EngineCommand,
  type EngineCommandMessages,
  type EngineCommandType,
} from '../engine-commands'
import { assetForm, inflate, sha256Hex } from '../release-asset'
import { instantiateEngine, type EngineFrame, type EngineModule } from './engine-module'

type CommandMessage = { type: EngineCommandType; id?: number } & Record<string, unknown>

type WorkerScope = {
  postMessage(message: unknown, transfer?: Transferable[]): void
  onmessage: ((event: { data: unknown }) => void) | null
  importScripts(...urls: string[]): void
  fetch?: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>
}

// Looked up on every post, so a test that wraps `self.postMessage` sees every message.
const scope = globalThis as unknown as WorkerScope

type ResourceFailure = {
  path?: string
  kind: 'manifest' | 'fetch' | 'http' | 'integrity' | 'decode'
  status?: number
  workerElapsedMs: number
}

type InitializationObservation = {
  commandId?: number
  generation?: number
  origin: number
  started: number
  completed: number
  firstFailure?: ResourceFailure
}

const RUNTIME_VERSION = 'wasm'
const WORKER_PATH = 'web/engine-wasm-worker.js'
const PROGRESS_INTERVAL_MS = 1_000
const NULL_BODY_STATUSES = [204, 205, 304]
const nativeFetch = scope.fetch?.bind(globalThis)
let downloadedBytes = 0
let progressReportedAt = -Infinity

let engine: EngineModule | null = null
let commandQueue = Promise.resolve()
let activeMatchId: string | null = null
// The match `start` is launching, before it answers and becomes the active match.
let startingMatchId: string | null = null
let commandError: string | null = null
let release: BrowserRelease
let cardImages: Record<string, string[]>
let initializationObservation: InitializationObservation | undefined

/** Failure text whose first line names the error class, also where stacks hold only frames. */
function errorText(error: unknown): string {
  const value = error as { name?: unknown; message?: unknown; stack?: unknown } | null
  if (typeof value?.name !== 'string' || typeof value?.message !== 'string') {
    return String(error)
  }
  const head = `${value.name}: ${value.message}`
  const stack = typeof value.stack === 'string' ? value.stack : ''
  return stack.startsWith(value.name) ? stack : stack ? `${head}\n${stack}` : head
}

/** Posts the byte total now, so a finished download's last bytes reach the host unthrottled. */
function reportDownloaded() {
  const now = performance.now()
  progressReportedAt = now
  scope.postMessage({ event: 'download-progress', data: { bytes: downloadedBytes }, at: now })
}

function noteDownloaded(byteLength: number) {
  downloadedBytes += byteLength
  if (performance.now() - progressReportedAt >= PROGRESS_INTERVAL_MS) {
    reportDownloaded()
  }
}

/** Streams a release asset unchanged, counting its bytes as download progress. */
async function countedFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const response = await nativeFetch!(input, init)
  // Responses the Response constructor cannot rebuild pass through unchanged.
  if (
    !response.body ||
    response.type === 'opaque' ||
    response.status < 200 ||
    response.status > 599
  ) {
    return response
  }
  const reader = response.body.getReader()
  const body = new ReadableStream({
    async pull(controller) {
      try {
        const { done, value } = await reader.read()
        if (done) {
          reportDownloaded()
          controller.close()
        } else {
          noteDownloaded(value.byteLength)
          controller.enqueue(value)
        }
      } catch (error) {
        controller.error(error)
      }
    },
    cancel(reason) {
      return reader.cancel(reason)
    },
  })
  const result = new Response(NULL_BODY_STATUSES.includes(response.status) ? null : body, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  })
  Object.defineProperty(result, 'url', { value: response.url })
  return result
}

const initializeElapsed = () =>
  Math.max(0, Math.round(performance.now() - initializationObservation!.origin))

function initializationResources() {
  if (!initializationObservation) {
    return undefined
  }
  const { commandId, generation, started, completed, firstFailure } = initializationObservation
  return { commandId, generation, started, completed, firstFailure }
}

function report(event: string, data?: unknown) {
  scope.postMessage({
    event,
    data:
      event === 'failure-diagnostic'
        ? { ...(data as object), initializationResources: initializationResources() }
        : data,
    at: performance.now(),
  })
}

function initializeMark(event: string, data: Record<string, unknown> = {}) {
  report(event, {
    ...data,
    commandId: initializationObservation!.commandId,
    generation: initializationObservation!.generation,
    workerElapsedMs: initializeElapsed(),
  })
}

/** An event the engine raised from inside a runtime call. */
function runtimeEvent(event: string, value: string) {
  if (event === 'replay-step') {
    return
  }
  if (event === 'error') {
    commandError = value
  } else if (event === 'ai-timeout') {
    // The match the engine was running, so the host never counts it for another one.
    report(event, { ...JSON.parse(value), matchId: startingMatchId ?? activeMatchId })
  } else {
    report(event, value)
  }
}

/** The module copies each frame into a buffer of its own, so the worker hands it over. */
function runtimeFrame(frame: EngineFrame) {
  scope.postMessage({ event: 'frame', data: frame, at: performance.now() }, [
    frame.payload.buffer as ArrayBuffer,
  ])
}

/**
 * The release asset's bytes after the manifest's size and hash check. A `.gz` asset is checked
 * as stored and, when `decompressGzip` is set, inflated; a server that already inflated it is
 * checked against the manifest's content size and hash. `onBytes(loaded, total)` sees the
 * download progress; `total` is decided once, from the response, as the size that will arrive.
 */
async function releaseAsset(
  path: string,
  decompressGzip = false,
  onBytes?: (loaded: number, total: number) => void,
): Promise<Uint8Array<ArrayBuffer>> {
  const observation = initializationObservation
  if (observation) {
    observation.started++
  }
  const diagnosticPath = `/${path}`
  const failure: ResourceFailure = {
    path:
      diagnosticPath.length <= 240 &&
      /^\/(web|catalog|wasm)\/[a-zA-Z0-9_./-]+$/.test(diagnosticPath)
        ? diagnosticPath
        : undefined,
    kind: 'manifest',
    workerElapsedMs: 0,
  }
  try {
    const expected = release.assets.find((asset) => asset.path === path)
    if (!expected) {
      throw new Error(`Release asset is missing: ${path}`)
    }
    failure.kind = 'fetch'
    // `fetch` is `countedFetch`, so asset bytes count as progress.
    const response = await scope.fetch!(expected.url)
    if (!response.ok) {
      failure.kind = 'http'
      failure.status = response.status
      throw new Error(`Asset download failed: ${path} (${response.status})`)
    }
    // A server that sends a `.gz` asset with `Content-Encoding: gzip` delivers it inflated.
    const encoding = response.headers.get('content-encoding') ?? ''
    const length = Number(response.headers.get('content-length'))
    const arrivesInflated =
      path.endsWith('.gz') &&
      expected.contentBytes != null &&
      (/gzip/i.test(encoding) || length === expected.contentBytes)
    const total = (arrivesInflated ? expected.contentBytes : expected.bytes)!
    let bytes = new Uint8Array(
      onBytes
        ? await readCounted(response, (loaded) => onBytes(loaded, total))
        : await response.arrayBuffer(),
    )
    failure.kind = 'integrity'
    const form = await assetForm(expected, bytes)
    if (!form) {
      throw new Error(`Release asset mismatch: ${path}. Refresh and retry.`)
    }
    if (decompressGzip && form === 'stored' && path.endsWith('.gz')) {
      failure.kind = 'decode'
      try {
        bytes = await inflate(bytes, expected.contentBytes!)
      } catch (error) {
        throw new Error(`Release asset could not be decompressed: ${path} (${errorText(error)})`)
      }
    }
    if (observation) {
      observation.completed++
    }
    return bytes
  } catch (error) {
    if (observation && !observation.firstFailure) {
      observation.firstFailure = { ...failure, workerElapsedMs: initializeElapsed() }
    }
    throw error
  }
}

/** Reads a body into one buffer, reporting the bytes received so far. */
async function readCounted(response: Response, onBytes: (received: number) => void) {
  const chunks: Uint8Array[] = []
  let received = 0
  const reader = response.body!.getReader()
  for (;;) {
    const { done, value } = await reader.read()
    if (done) {
      break
    }
    chunks.push(value)
    received += value.byteLength
    onBytes(received)
  }
  const bytes = new Uint8Array(received)
  let offset = 0
  for (const chunk of chunks.splice(0)) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return bytes.buffer
}

async function releaseJson<T>(path: string, decompressGzip = false): Promise<T> {
  return JSON.parse(new TextDecoder().decode(await releaseAsset(path, decompressGzip))) as T
}

/** Checks the release the host passed to `initialize`, loads the module and announces it. */
async function loadEngine(data: CommandMessage): Promise<EngineModule> {
  release = data['release'] as BrowserRelease
  if (release?.schemaVersion !== 2 || !Array.isArray(release.assets)) {
    throw new Error('Release manifest is incompatible. Refresh and retry.')
  }
  await releaseAsset(WORKER_PATH)
  report('release-ready', { releaseId: release.releaseId })
  cardImages = await releaseJson('catalog/card-images.json.gz', true)

  const entry = release.runtimes?.wasm as { module?: unknown; loader?: unknown } | undefined
  if (typeof entry?.module !== 'string' || typeof entry?.loader !== 'string') {
    throw new Error('The release names no Wasm engine module. Refresh and retry.')
  }
  const loaderUrl = URL.createObjectURL(
    new Blob([(await releaseAsset(entry.loader)) as BlobPart], { type: 'text/javascript' }),
  )
  try {
    scope.importScripts(loaderUrl)
  } finally {
    URL.revokeObjectURL(loaderUrl)
  }

  const asset = release.assets.find((candidate) => candidate.path === entry.module)
  // Once per PROGRESS_INTERVAL_MS, then the final count. The total is the size that arrives,
  // inflated when the server decoded the `.gz`, chosen once so the share never goes backwards.
  let reportedAt = -Infinity
  let loaded = 0
  let total = asset?.bytes ?? 0
  const progress = (final = false) => {
    const now = performance.now()
    if (final || now - reportedAt >= PROGRESS_INTERVAL_MS) {
      reportedAt = now
      report('module-progress', { loadedBytes: loaded, totalBytes: Math.max(total, loaded) })
    }
  }
  let moduleBytes: Uint8Array | null = await releaseAsset(
    entry.module,
    true,
    (loadedBytes, totalBytes) => {
      loaded = loadedBytes
      total = totalBytes
      progress()
    },
  )
  progress(true)
  const module = await instantiateEngine(moduleBytes, runtimeEvent, runtimeFrame)
  moduleBytes = null
  report('runtime-ready')
  initializeMark('facade-ready')
  return module
}

type CatalogEntry = { file: string; sha256: string; bytes?: number; compressedBytes?: number }
type CatalogManifest = { archive: CatalogEntry; index?: CatalogEntry; cardNames?: CatalogEntry }

/**
 * Downloads the catalog archive, identity index and card-name index, checks each against the
 * catalog manifest, hands them to the module as files, and initializes the engine's catalog.
 * Answers the catalog version.
 */
async function installCatalog(module: EngineModule): Promise<string> {
  const manifest = await releaseJson<CatalogManifest>('catalog/manifest.json')
  report('catalog-download-start', {
    bytes:
      manifest.archive.compressedBytes! +
      (manifest.index?.bytes ?? 0) +
      (manifest.cardNames?.bytes ?? 0),
  })
  const resource = async ({ file: name, sha256 }: CatalogEntry) => {
    const bytes = await releaseAsset(`catalog/${name}`, name.endsWith('.gz'))
    const file = name.endsWith('.gz') ? name.slice(0, -3) : name
    if ((await sha256Hex(bytes)) !== sha256) {
      throw new Error(`Catalog checksum mismatch: ${file}`)
    }
    const path = `/str/${file}`
    module.addFile(path, bytes)
    return { path, bytes: bytes.byteLength }
  }
  const archive = await resource(manifest.archive)
  const index = manifest.index && (await resource(manifest.index))
  let cardNames = null
  if (manifest.cardNames) {
    try {
      cardNames = await resource(manifest.cardNames)
    } catch (error) {
      report('card-name-index-unavailable', String(error))
    }
  }
  report('catalog-assets-ready', { indexed: Boolean(index) })
  // An empty path: the engine builds that index itself.
  const version = await module.call(
    'initialize',
    archive.path,
    `/files/browser-engine/${manifest.archive.sha256}`,
    index?.path ?? '',
    manifest.archive.sha256,
    true,
    cardNames?.path ?? '',
  )
  if (!version) {
    throw new Error('Catalog initialization failed; see engine error')
  }
  for (const asset of [archive, index, cardNames]) {
    if (asset) {
      module.removeFile(asset.path)
    }
  }
  report('initialized', version)
  return version
}

/** Runs one command from the table and reads its answer. */
async function run<K extends Exclude<EngineCommandType, 'initialize'>>(
  type: K,
  message: EngineCommandMessages[K],
): Promise<unknown> {
  const command = ENGINE_COMMANDS[type] as EngineCommand<EngineCommandMessages[K]>
  const [name, ...args] = command.call(message)
  const answer = await engine!.call(name, ...args)
  if (!answer) {
    throw new Error(command.failure ?? `Engine ${type} failed; see engine error`)
  }
  return command.answer === 'json' ? JSON.parse(answer) : undefined
}

async function execute(data: CommandMessage): Promise<unknown> {
  switch (data.type) {
    case 'initialize': {
      if (data['protocol'] !== WORKER_PROTOCOL) {
        throw new Error('This page is older than the game engine. Refresh and retry.')
      }
      initializationObservation = {
        commandId: data.id,
        generation: data['generation'] as number | undefined,
        origin: performance.now(),
        started: 0,
        completed: 0,
      }
      initializeMark('initializing')
      engine = await loadEngine(data)
      return installCatalog(engine)
    }
    case 'start': {
      const message = data as unknown as EngineCommandMessages['start']
      startingMatchId = message.matchId ?? null
      let result
      try {
        result = (await run('start', message)) as { matchId: string; deckRejected?: unknown }
      } finally {
        startingMatchId = null
      }
      if (!result.deckRejected) {
        activeMatchId = result.matchId
        report('started', result)
      }
      return result
    }
    case 'metadata': {
      const result = (await run(
        'metadata',
        data as unknown as EngineCommandMessages['metadata'],
      )) as Record<
        string,
        { name: string; isToken?: boolean; types?: string; imageUrl?: string | null }
      >
      for (const card of Object.values(result)) {
        const name = card.name
          .replace(/ Token$/, '')
          .trim()
          .toLowerCase()
        card.imageUrl =
          cardImages[`${card.isToken && card.types !== 'Dungeon' ? 1 : 0}:${name}`]?.[0] ?? null
        delete card.isToken
      }
      return result
    }
    case 'memory': {
      const result = {
        ...((await run('memory', {})) as object),
        memoryMeasurementAvailable: true,
      }
      report('memory', result)
      return result
    }
    case 'close':
      await run('close', {})
      activeMatchId = null
      return undefined
    default:
      return run(data.type, data as never)
  }
}

async function dispatch(data: CommandMessage, enqueuedAt: number) {
  if (data.id != null) {
    report('command-start', {
      id: data.id,
      type: data.type,
      queueDurationMs: Math.max(0, Math.round(performance.now() - enqueuedAt)),
    })
  }
  commandError = null
  try {
    const result = await execute(data)
    if (data.id != null) {
      report('reply', { id: data.id, result })
    }
  } catch (error) {
    const message = String(commandError ?? errorText(error))
    if (data.id != null) {
      report('command-error', { type: data.type, message })
      report('reply', { id: data.id, error: message })
    } else if (activeMatchId) {
      report('match-error', JSON.stringify([activeMatchId, message]))
    } else {
      report('command-error', { type: data.type, message })
    }
  }
}

if (nativeFetch) {
  scope.fetch = countedFetch
}
report('worker-online', { runtimeReady: true, runtimeVersion: RUNTIME_VERSION })
scope.onmessage = ({ data }) => {
  const message = data as { type?: unknown; nonce?: unknown } | null
  if (message?.type === 'heartbeat') {
    scope.postMessage({ event: 'heartbeat', data: { nonce: message.nonce }, at: performance.now() })
    return
  }
  if (message?.type === 'failure-diagnostic') {
    // Bypass the queue: the active receive may never return.
    let snapshot: unknown = { runtime: 'unavailable' }
    try {
      snapshot = engine ? JSON.parse(engine.failureDiagnostic()) : snapshot
    } catch {
      /* A module that has trapped may not answer; report it as unavailable. */
    }
    report('failure-diagnostic', snapshot)
    return
  }
  const enqueuedAt = performance.now()
  commandQueue = commandQueue.then(() => dispatch(data as CommandMessage, enqueuedAt))
}
