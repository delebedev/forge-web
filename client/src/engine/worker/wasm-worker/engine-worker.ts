// The engine worker, released as one classic script (`web/engine-wasm-worker.js`). Its protocol:
// the command queue, `command-start` and one `reply` per command, heartbeat, failure
// diagnostics, release asset downloads checked against the manifest, the catalog install and
// card metadata; the commands themselves are in `engine-commands.ts`. See
// `browser-engine/README.md` for the contract.
//
// The manifest's `runtimes.wasm` entry names the module (`module`, brotli-encoded) and its
// loader script (`loader`). Both are checked against the manifest like every release asset.
// The module is served with `Content-Encoding: br`, so it arrives decoded and is checked against
// the manifest's content size and hash; the worker drops its reference to it once it is loaded.

import type { BrowserRelease } from '../browser-release'
import {
  ENGINE_COMMANDS,
  STALE_PAGE_REFUSAL,
  WORKER_PROTOCOL,
  type EngineCommand,
  type EngineCommandMessages,
  type EngineCommandType,
  type ModuleCommandType,
} from '../engine-commands'
import { ENGINE_RUNTIME } from '../browser-runtime'
import { cardImage, printedFace, type CardImages } from '../../../shared/cards/card-artwork'
import { assetMatches } from '../release-asset'
import { instantiateEngine, type EngineFrame, type EngineModule } from './engine-module'

type CommandMessage = { type: EngineCommandType; id?: number } & Record<string, unknown>

type WorkerScope = {
  postMessage(message: unknown, transfer?: Transferable[]): void
  onmessage: ((event: { data: unknown }) => void) | null
  importScripts(...urls: string[]): void
  addEventListener?(type: 'error', listener: (event: { error?: unknown }) => void): void
  fetch?: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>
}

// Looked up on every post, so a test that wraps `self.postMessage` sees every message.
const scope = globalThis as unknown as WorkerScope

type ResourceFailure = {
  path?: string
  kind: 'manifest' | 'fetch' | 'stall' | 'http' | 'integrity' | 'decode'
  status?: number
  workerElapsedMs: number
}

type InitializationObservation = {
  commandId?: number
  generation?: number
  origin: number
  started: number
  completed: number
  /** Downloads that failed transiently and were fetched again. */
  retried: number
  firstFailure?: ResourceFailure
}

const RUNTIME_VERSION = 'wasm'
const WORKER_PATH = 'web/engine-wasm-worker.js'
const PROGRESS_INTERVAL_MS = 1_000
const NULL_BODY_STATUSES = [204, 205, 304]
// A release asset whose download fails on the network (the request, or its body mid-stream),
// stalls, or answers a status a retry may cure is fetched again after each of these pauses, then
// fails the start. A download stalls when no byte arrives for ASSET_STALL_MS; three stalled
// attempts and their pauses (50 s) end inside the host's 60 s deadline without download bytes, so
// the worker names the stall before the host times out.
// browser-wasm-worker.test.ts checks this budget against ENGINE_RUNTIME.initializationTimeoutMs.
const ASSET_RETRY_DELAYS_MS = [1_000, 4_000]
const ASSET_STALL_MS = 15_000
const RETRYABLE_STATUSES = [408, 425, 429, 500, 502, 503, 504]
// Compiling and instantiating the verified module takes a few seconds, or about 20 s on a slow
// phone. A browser that compiles it with its optimizing tier only (Firefox skips its fast tier on
// some devices) takes minutes. While it compiles, the worker posts `module-compiling` every
// MODULE_COMPILE_TICK_MS, which keeps the host's deadline open, and gives up after the limit the
// host passes in `initialize` (ENGINE_RUNTIME.moduleCompileLimitMs), naming the cause.
const MODULE_COMPILE_TICK_MS = 10_000
const CRASH_FIRST_FRAMES = 30
const CRASH_LAST_FRAMES = 15
const CRASH_FRAME_CHARS = 120
const nativeFetch = scope.fetch?.bind(globalThis)
let downloadedBytes = 0
let progressReportedAt = -Infinity

let engine: EngineModule | null = null
// Set once `initialize` has installed the catalog. From then on, `metadata` sent while a queued
// command executes skips the queue; on an idle queue it runs as a queued command, so the page
// times it, busy marks included, like any other.
let catalogReady = false
// Set once `initialize` ran for a page that asked for engine images.
let imagesReady = false
// Nothing ran since then: only such an engine is what an image was taken against.
let untouched = false
let executing = false
// Lookups that skipped the queue and are not yet answered.
const lookups = new Map<CommandMessage, { answered: Promise<void>; enqueuedAt: number }>()
let commandQueue = Promise.resolve()
let activeMatchId: string | null = null
// The match `start` is launching, before it answers and becomes the active match.
let startingMatchId: string | null = null
let commandError: string | null = null
let release: BrowserRelease
let cardImages: CardImages
let initializationObservation: InitializationObservation | undefined

/** A download that stayed silent through every retry; its reply says `stalled`. */
class DownloadStall extends Error {}

/** The browser did not compile and instantiate the module in time; its reply says `compileTimedOut`. */
class ModuleCompileTimeout extends Error {}

/** The page speaks another protocol: a page from an older release. Its reply says `stalePage`. */
class StalePage extends Error {}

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

/**
 * The stack frames of the error that stopped the worker, without its message and URL paths. A
 * stack overflow repeats itself in the middle, so a long stack keeps its first and last frames.
 */
function crashStack(error: unknown): string | undefined {
  const stack = (error as { stack?: unknown } | null | undefined)?.stack
  if (typeof stack !== 'string') {
    return undefined
  }
  // V8 puts the name and message above its `at` frames; other browsers give `name@location` only.
  const lines = stack.split('\n')
  const v8 = lines.filter((line) => /^ {4}at /.test(line))
  const frames = (v8.length ? v8 : lines.filter((line) => line.includes('@'))).map((line) =>
    line
      .trim()
      .replace(/\b(?:blob|https?|file|wasm):[^\s()]*\//g, '')
      .slice(0, CRASH_FRAME_CHARS),
  )
  if (frames.length > CRASH_FIRST_FRAMES + CRASH_LAST_FRAMES) {
    const left = frames.length - CRASH_FIRST_FRAMES - CRASH_LAST_FRAMES
    frames.splice(CRASH_FIRST_FRAMES, left, `… ${left} frames`)
  }
  return frames.join('\n') || undefined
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
  const { commandId, generation, started, completed, retried, firstFailure } =
    initializationObservation
  return { commandId, generation, started, completed, retried, firstFailure }
}

function report(event: string, data?: unknown, transfer?: Transferable[]) {
  const message = {
    event,
    data:
      event === 'failure-diagnostic'
        ? { ...(data as object), initializationResources: initializationResources() }
        : data,
    at: performance.now(),
  }
  scope.postMessage(message, transfer)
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
  } else if (event === 'contained-fault') {
    report(event, { ...JSON.parse(value), matchId: startingMatchId ?? activeMatchId })
  } else if (event === 'ai-cut') {
    report(event, { ordinal: Number(value), matchId: startingMatchId ?? activeMatchId })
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
 * The release asset's bytes after the manifest's size and hash check. A `.br` asset arrives
 * decoded (`Content-Encoding: br`) and is checked as its content. `onBytes(loaded)` sees the
 * download progress in bytes that arrive, which for a `.br` asset are decoded bytes.
 */
async function releaseAsset(
  path: string,
  onBytes?: (loaded: number) => void,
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
    const bytes = await downloadAsset(path, expected.url, failure, onBytes, observation)
    failure.kind = 'integrity'
    let matches: boolean
    try {
      matches = await assetMatches(expected, bytes)
    } catch (error) {
      // A `.br` asset that arrived still encoded: the server sent no `Content-Encoding: br`.
      failure.kind = 'decode'
      throw error
    }
    if (!matches) {
      throw new Error(`Release asset mismatch: ${path}. Refresh and retry.`)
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

/**
 * Downloads one asset's body, fetching it again after a pause when the network drops it, no byte
 * arrives for ASSET_STALL_MS, or the server answers a retryable status. `failure` names the last
 * attempt's failure.
 */
async function downloadAsset(
  path: string,
  url: string,
  failure: ResourceFailure,
  onBytes: ((loaded: number) => void) | undefined,
  observation: InitializationObservation | undefined,
): Promise<Uint8Array<ArrayBuffer>> {
  for (let attempt = 0; ; attempt++) {
    const retry = async (error: unknown) => {
      if (attempt >= ASSET_RETRY_DELAYS_MS.length) {
        throw error
      }
      if (observation) {
        observation.retried++
      }
      report('asset-retry', {
        path,
        attempt: attempt + 1,
        kind: failure.kind,
        status: failure.status,
      })
      await new Promise((resolve) => setTimeout(resolve, ASSET_RETRY_DELAYS_MS[attempt]))
    }
    failure.kind = 'fetch'
    failure.status = undefined
    const abort = new AbortController()
    let stallTimer: ReturnType<typeof setTimeout> | undefined
    const awaitBytes = () => {
      clearTimeout(stallTimer)
      stallTimer = setTimeout(() => {
        failure.kind = 'stall'
        abort.abort()
      }, ASSET_STALL_MS)
    }
    let response: Response
    try {
      awaitBytes()
      // `fetch` is `countedFetch`, so asset bytes count as progress.
      response = await scope.fetch!(url, { signal: abort.signal })
      if (response.ok) {
        return new Uint8Array(
          await readCounted(response, (loaded) => {
            awaitBytes()
            onBytes?.(loaded)
          }),
        )
      }
    } catch (error) {
      clearTimeout(stallTimer)
      // The request failed, the connection dropped while its body arrived, or it stalled.
      await retry(
        // Set by the stall timer, which TypeScript does not see run.
        (failure.kind as ResourceFailure['kind']) === 'stall'
          ? new DownloadStall(
              `The game download stalled: no data for ${ASSET_STALL_MS / 1000} s (${path}). ` +
                'Check your connection and start a new game.',
            )
          : error,
      )
      continue
    } finally {
      clearTimeout(stallTimer)
    }
    failure.kind = 'http'
    failure.status = response.status
    const error = new Error(`Asset download failed: ${path} (${response.status})`)
    if (!RETRYABLE_STATUSES.includes(response.status)) {
      throw error
    }
    await retry(error)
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

/** What `isSaved` says of the two large files a start needs: the engine module and the catalog. */
let filesSaved: Promise<boolean | undefined>[] = []

/**
 * Whether the browser still has this release file, for the start's health message; undefined when it
 * does not say. Asked beside the start, which never waits for the answer. WebKit's resource timing
 * hides what came over the network, so the browser's cache is asked directly.
 */
async function isSaved(path: unknown): Promise<boolean | undefined> {
  const url = release.assets.find((asset) => asset.path === path)?.url
  if (!url || !nativeFetch) {
    return undefined
  }
  const abort = new AbortController()
  try {
    const { ok } = await nativeFetch(url, {
      cache: 'only-if-cached',
      mode: 'same-origin',
      signal: abort.signal,
    })
    abort.abort()
    return ok
  } catch {
    return false
  }
}

async function releaseJson<T>(path: string): Promise<T> {
  return JSON.parse(new TextDecoder().decode(await releaseAsset(path))) as T
}

/** Checks the release the host passed to `initialize`, loads the module and announces it. */
async function loadEngine(data: CommandMessage): Promise<EngineModule> {
  release = data['release'] as BrowserRelease
  if (release?.schemaVersion !== 2 || !Array.isArray(release.assets)) {
    throw new Error('Release manifest is incompatible. Refresh and retry.')
  }
  // A page loaded before the limit existed sends none; it gets this release's own.
  const requestedLimit = data['moduleCompileLimitMs']
  const limitMs =
    Number.isSafeInteger(requestedLimit) && (requestedLimit as number) > 0
      ? (requestedLimit as number)
      : ENGINE_RUNTIME.moduleCompileLimitMs!
  filesSaved = [isSaved((release.runtimes?.wasm as { module?: unknown } | undefined)?.module)]
  await releaseAsset(WORKER_PATH)
  report('release-ready', { releaseId: release.releaseId })
  cardImages = await releaseJson('catalog/card-images.json.br')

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
  // Once per PROGRESS_INTERVAL_MS, then the final count, against the decoded module's size.
  let reportedAt = -Infinity
  let loaded = 0
  const total = asset?.contentBytes ?? asset?.bytes ?? 0
  const progress = (final = false) => {
    const now = performance.now()
    if (final || now - reportedAt >= PROGRESS_INTERVAL_MS) {
      reportedAt = now
      report('module-progress', { loadedBytes: loaded, totalBytes: Math.max(total, loaded) })
    }
  }
  let moduleBytes: Uint8Array | null = await releaseAsset(entry.module, (loadedBytes) => {
    loaded = loadedBytes
    progress()
  })
  progress(true)
  const compileStarted = performance.now()
  const compileMs = () => Math.round(performance.now() - compileStarted)
  report('module-verified')
  let limit: ReturnType<typeof setTimeout> | undefined
  const tick = setInterval(
    () => report('module-compiling', { elapsedMs: compileMs() }),
    MODULE_COMPILE_TICK_MS,
  )
  const module = await Promise.race([
    instantiateEngine(
      moduleBytes,
      runtimeEvent,
      runtimeFrame,
      data['scopedGuestPrintings'] === true
        ? (name, set, number) => printedFace(cardImages, name, set, number)?.slot ?? -1
        : undefined,
      data['images'] === true,
    ),
    new Promise<never>((_, reject) => {
      limit = setTimeout(
        () =>
          reject(
            new ModuleCompileTimeout(
              `This browser did not prepare the game engine within ${Math.round(limitMs / 60_000)} ` +
                'minutes, so games cannot start in it on this device. Try another browser, such as Chrome.',
            ),
          ),
        limitMs,
      )
    }),
  ]).finally(() => {
    clearTimeout(limit)
    clearInterval(tick)
  })
  moduleBytes = null
  report('runtime-ready', { compileMs: compileMs() })
  initializeMark('facade-ready')
  return module
}

type CatalogEntry = { file: string; sha256: string; bytes: number }
type CatalogManifest = { archive: CatalogEntry; index?: CatalogEntry; cardNames?: CatalogEntry }

/**
 * Downloads the catalog archive, identity index and card-name index, checks each against the
 * catalog manifest, hands them to the module as files, and initializes the engine's catalog.
 * Answers the catalog version.
 */
async function installCatalog(module: EngineModule, images: boolean): Promise<string> {
  const manifest = await releaseJson<CatalogManifest>('catalog/manifest.json')
  report('catalog-download-start', {
    bytes: manifest.archive.bytes + (manifest.index?.bytes ?? 0) + (manifest.cardNames?.bytes ?? 0),
  })
  const resource = async ({ file: name, sha256 }: CatalogEntry) => {
    const path = `catalog/${name}`
    const bytes = await releaseAsset(path)
    const file = name.replace(/\.br$/, '')
    // `releaseAsset` checked the bytes' hash against the release; the catalog must name the same
    // content, which spares hashing the 35 MB archive twice.
    const asset = release.assets.find((candidate) => candidate.path === path)!
    if ((asset.contentSha256 ?? asset.sha256) !== sha256) {
      throw new Error(`Catalog checksum mismatch: ${file}`)
    }
    module.addFile(`/str/${file}`, bytes)
    return { path: `/str/${file}`, bytes: bytes.byteLength }
  }
  filesSaved.push(isSaved(`catalog/${manifest.archive.file}`))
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
  const install = async () => {
    const installed = await module.call(
      'initialize',
      archive.path,
      `/files/browser-engine/${manifest.archive.sha256}`,
      // An empty path: the engine builds that index itself.
      index?.path ?? '',
      manifest.archive.sha256,
      true,
      cardNames?.path ?? '',
    )
    if (!installed) {
      throw new Error('Catalog initialization failed; see engine error')
    }
    for (const asset of [archive, index, cardNames]) {
      if (asset) {
        module.removeFile(asset.path)
      }
    }
    return installed
  }
  const version = await (images ? module.starting(install) : install())
  void Promise.all(filesSaved).then((saved) => {
    if (!saved.includes(undefined)) {
      report('engine-files', { saved: !saved.includes(false) })
    }
  })
  report('initialized', version)
  return version
}

/** Runs one command from the table and reads its answer. */
async function run<K extends ModuleCommandType>(
  type: K,
  message: EngineCommandMessages[K],
): Promise<unknown> {
  untouched = false
  const command = ENGINE_COMMANDS[type] as EngineCommand<EngineCommandMessages[K]>
  const answer = await engine!.call(...command.call(message))
  if (!answer) {
    throw new Error(command.failure ?? `Engine ${type} failed; see engine error`)
  }
  return command.answer === 'json'
    ? JSON.parse(answer)
    : command.answer === 'text'
      ? answer
      : undefined
}

async function execute(data: CommandMessage): Promise<unknown> {
  switch (data.type) {
    case 'initialize': {
      if (data['protocol'] !== WORKER_PROTOCOL) {
        throw new StalePage(STALE_PAGE_REFUSAL)
      }
      initializationObservation = {
        commandId: data.id,
        generation: data['generation'] as number | undefined,
        origin: performance.now(),
        started: 0,
        completed: 0,
        retried: 0,
      }
      initializeMark('initializing')
      catalogReady = false
      engine = await loadEngine(data)
      imagesReady = false
      const images = data['images'] === true
      const version = await installCatalog(engine, images)
      imagesReady = images
      untouched = images
      if (images) {
        report('images-ready', null)
      }
      catalogReady = true
      return version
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
    case 'save-image':
      if (!imagesReady) {
        return { refused: 'The engine started without images' }
      }
      return engine!.saveImage()
    case 'load-image': {
      const { image, matchId, aiCuts } = data as unknown as EngineCommandMessages['load-image']
      if (!untouched) {
        throw new Error('An engine image needs a fresh engine started for images')
      }
      untouched = false
      engine!.loadImage(image)
      activeMatchId = matchId
      if (aiCuts && (await engine!.call('replayAiCuts', aiCuts.join(','))) !== 'ok') {
        throw new Error('The engine image cannot repeat the recorded AI cuts')
      }
      return { matchId }
    }
    case 'metadata': {
      const result = (await run(
        'metadata',
        data as unknown as EngineCommandMessages['metadata'],
      )) as Record<string, { name: string; tokenScript?: string | null; imageUrl?: string | null }>
      for (const card of Object.values(result)) {
        Object.assign(card, cardImage(cardImages, card))
        delete card.tokenScript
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

/**
 * Answers `metadata` beside the queue. It posts no `command-start`, which names the one queued
 * command executing, and leaves that command's engine error alone. A lookup still unanswered when
 * that command ends is started then (`startLateLookups`).
 */
async function answerMetadata(data: CommandMessage) {
  const queuedError = commandError
  try {
    report('reply', { id: data.id, result: await execute(data) })
  } catch (error) {
    // An engine error raised during the lookup is its own; hand the slot back unless the queued
    // command has written to it since.
    const own = commandError === queuedError ? null : commandError
    report('reply', { id: data.id, error: String(own ?? errorText(error)) })
    if (own !== null && commandError === own) {
      commandError = queuedError
    }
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
  executing = true
  try {
    const result = await execute(data)
    if (data.id != null) {
      const image = (result as { image?: Uint8Array } | undefined)?.image
      report('reply', { id: data.id, result }, image && [image.buffer as ArrayBuffer])
    }
  } catch (error) {
    const message = String(commandError ?? errorText(error))
    if (data.id != null) {
      report('command-error', { type: data.type, message })
      report('reply', {
        id: data.id,
        error: message,
        ...(error instanceof DownloadStall ? { stalled: true } : {}),
        ...(error instanceof ModuleCompileTimeout ? { compileTimedOut: true } : {}),
        ...(error instanceof StalePage ? { stalePage: true } : {}),
        ...(engine?.trapped() ? { trapped: true } : {}),
      })
    } else if (activeMatchId) {
      report('match-error', JSON.stringify([activeMatchId, message]))
    } else {
      report('command-error', { type: data.type, message })
    }
  } finally {
    executing = false
  }
  await startLateLookups()
}

/**
 * Lookups that skipped the queue and outlived its command become the executing command, one
 * after another, before the next queued one starts, so the page times each as it would any other.
 */
async function startLateLookups() {
  for (const [data, { answered, enqueuedAt }] of [...lookups]) {
    report('command-start', {
      id: data.id,
      type: data.type,
      queueDurationMs: Math.max(0, Math.round(performance.now() - enqueuedAt)),
    })
    await answered
  }
}

if (nativeFetch) {
  scope.fetch = countedFetch
}
// The page's `onerror` gets no stack, so the worker keeps the error that stopped it for the failure
// diagnostic. The listener only keeps it: after a stack overflow it may have little stack left.
let uncaught: unknown
scope.addEventListener?.('error', (event) => {
  uncaught ??= event.error
})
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
    try {
      snapshot = { ...(snapshot as object), crashStack: crashStack(uncaught) }
    } catch {
      /* The report goes without the stack. */
    }
    report('failure-diagnostic', snapshot)
    return
  }
  const enqueuedAt = performance.now()
  if (message?.type === 'metadata' && catalogReady && executing) {
    // A catalog lookup need not wait for the active receive, which may last a whole AI turn.
    const lookup = data as CommandMessage
    const answered = answerMetadata(lookup).finally(() => lookups.delete(lookup))
    lookups.set(lookup, { answered, enqueuedAt })
    return
  }
  commandQueue = commandQueue.then(() => dispatch(data as CommandMessage, enqueuedAt))
}
