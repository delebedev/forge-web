// The worker protocol both engine runtimes speak: the command queue, `command-start` and one
// `reply` per command, heartbeat, failure diagnostics, release asset downloads checked against
// the manifest, the catalog install and card metadata. The release build puts this file in
// front of each runtime's worker script (`engine-worker.js` for CheerpJ,
// `engine-wasm-worker.js` for Wasm). That script loads its runtime and calls `startWorker`.
//
// `runtime` is the engine facade both runtimes expose: `initialize*`, `start`, `receive`,
// `receiveSilently`, `metadata`, `decklist`, `validatePuzzle`, `advice`, `draft`,
// `draftComplete`, `sealed`, `memory` and `close`, each answering a string or a boolean.
//
// The release joins the parts into one classic script, so each part lists in a `global`
// comment the names it takes from another and in an `exported` comment the names it gives.
/* exported releaseRequests, warmupRunning, noteHostedFailure, countedFetch, runtimeEvent,
   awaitFailureDiagnostic, acceptRelease, releaseJson, initializeMark, startWorker */

const PROGRESS_INTERVAL_MS = 1_000
const NULL_BODY_STATUSES = [204, 205, 304]
const nativeFetch = globalThis.fetch?.bind(globalThis)
let downloadedBytes = 0
let releaseRequests = 0
let warmupRunning = false
let progressReportedAt = -Infinity
// The current command's first hosted runtime request that produced no response, else its first
// one that returned an HTTP error or failed reading the body of its response. A missing response
// outranks an HTTP error, which the runtime may expect for an optional file. The runtime may
// recover from either, so it is reported only when the command fails.
let hostedFailure = null

function noteHostedFailure(path, status) {
  if (!hostedFailure || (status === 0 && hostedFailure.status !== 0)) {
    hostedFailure = { path, status }
  }
}

/** Failure text whose first line names the error class, also where stacks hold only frames. */
function errorText(error) {
  if (typeof error?.name !== 'string' || typeof error?.message !== 'string') {
    return String(error)
  }
  const head = `${error.name}: ${error.message}`
  const stack = typeof error.stack === 'string' ? error.stack : ''
  return stack.startsWith(error.name) ? stack : stack ? `${head}\n${stack}` : head
}

function noteDownloaded(byteLength) {
  downloadedBytes += byteLength
  if (performance.now() - progressReportedAt >= PROGRESS_INTERVAL_MS) {
    reportDownloaded()
  }
}

/** Posts the byte total now, so a finished download's last bytes reach the host unthrottled. */
function reportDownloaded() {
  const now = performance.now()
  progressReportedAt = now
  postMessage({ event: 'download-progress', data: { bytes: downloadedBytes }, at: now })
}

/** Responses the Response constructor cannot rebuild pass through unchanged. */
function rebuildable(response) {
  return response.type !== 'opaque' && response.status >= 200 && response.status <= 599
}

function rebuilt(response, body) {
  const result = new Response(NULL_BODY_STATUSES.includes(response.status) ? null : body, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  })
  Object.defineProperty(result, 'url', { value: response.url })
  return result
}

/** Streams a release asset unchanged, counting it as activity until its body ends. */
async function countedFetch(input, init) {
  releaseRequests++
  let open = true
  const finish = () => {
    if (open) {
      open = false
      releaseRequests--
    }
  }
  let response
  try {
    response = await nativeFetch(input, init)
  } catch (error) {
    finish()
    throw error
  }
  if (!response.body || !rebuildable(response)) {
    finish()
    return response
  }
  const reader = response.body.getReader()
  const body = new ReadableStream({
    async pull(controller) {
      try {
        const { done, value } = await reader.read()
        if (done) {
          reportDownloaded()
          finish()
          controller.close()
        } else {
          noteDownloaded(value.byteLength)
          controller.enqueue(value)
        }
      } catch (error) {
        finish()
        controller.error(error)
      }
    },
    cancel(reason) {
      finish()
      return reader.cancel(reason)
    },
  })
  return rebuilt(response, body)
}

let runtime
let diagnosticWake = null
let commandQueue = Promise.resolve()
let activeMatchId = null
// The match `start` is launching, before it answers and becomes the active match.
let startingMatchId = null
let commandError = null
let release
let cardImages
let initializationObservation
// A runtime that can answer a failure diagnostic at once, while a command runs: a function
// answering the snapshot JSON. CheerpJ answers through `awaitFailureDiagnostic` instead.
let runtimeFailureDiagnostic = null
// What the runtime's worker script passed to `startWorker`.
let engineWorker
const initializeElapsed = () =>
  Math.max(0, Math.round(performance.now() - initializationObservation.origin))
function initializationResources() {
  if (!initializationObservation) {
    return undefined
  }
  const { commandId, generation, started, completed, firstFailure } = initializationObservation
  return {
    commandId,
    generation,
    started,
    completed,
    firstFailure,
    ...engineWorker.resources?.(),
  }
}
const report = (event, data) =>
  postMessage({
    event,
    data:
      event === 'failure-diagnostic'
        ? { ...data, initializationResources: initializationResources() }
        : data,
    at: performance.now(),
  })
function initializeMark(event, data = {}) {
  report(event, {
    ...data,
    commandId: initializationObservation.commandId,
    generation: initializationObservation.generation,
    workerElapsedMs: initializeElapsed(),
  })
}

/** An event the engine raised from inside a runtime call. */
function runtimeEvent(event, value) {
  if (event === 'replay-step') {
    return
  }
  if (event === 'error') {
    commandError = value
  } else if (event === 'failure-diagnostic') {
    report(event, JSON.parse(value))
  } else if (event === 'ai-timeout') {
    // The match the engine was running, so the host never counts it for another one.
    report(event, { ...JSON.parse(value), matchId: startingMatchId ?? activeMatchId })
  } else if (event === 'frame') {
    const [matchId, payload] = JSON.parse(value)
    report(event, { matchId, payload })
  } else {
    report(event, value)
  }
}

/** Resolves when the host asks for a failure diagnostic, so a blocked engine can answer it. */
const awaitFailureDiagnostic = () =>
  new Promise((resolve) => {
    diagnosticWake = resolve
  })

async function digest(bytes) {
  const value = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  return Array.from(value, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

/**
 * The release asset's bytes after the manifest's size and hash check. A `.gz` asset is checked
 * as stored and, when `decompressGzip` is set, inflated; a server that already inflated it is
 * checked against the manifest's content size and hash. `onBytes(loaded, total)` sees the
 * download progress; `total` is decided once, from the response, as the size that will arrive.
 */
async function releaseAsset(path, decompressGzip = false, onBytes) {
  const observation = initializationObservation
  if (observation) {
    observation.started++
  }
  const diagnosticPath = `/${path}`
  const failure = {
    path:
      diagnosticPath.length <= 240 &&
      /^\/(web|lib|catalog|wasm)\/[a-zA-Z0-9_./-]+$/.test(diagnosticPath)
        ? diagnosticPath
        : undefined,
    kind: 'manifest',
    workerElapsedMs: 0,
  }
  try {
    const asset = await loadReleaseAsset(path, failure, onBytes)
    let bytes = asset.bytes
    if (decompressGzip && asset.stored) {
      failure.kind = 'decode'
      try {
        bytes = await inflate(bytes, asset.contentBytes)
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

/**
 * `{ bytes, stored, contentBytes }`: `stored` is false when the server delivered a `.gz` asset
 * inflated; `contentBytes` is the manifest's inflated size.
 */
async function loadReleaseAsset(path, failure, onBytes) {
  const expected = release.assets.find((asset) => asset.path === path)
  if (!expected) {
    throw new Error(`Release asset is missing: ${path}`)
  }
  failure.kind = 'fetch'
  // The worker script routes `fetch` through `countedFetch`, so asset bytes count as progress.
  const response = await fetch(expected.url)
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
  const total = arrivesInflated ? expected.contentBytes : expected.bytes
  const bytes = onBytes
    ? await readCounted(response, (loaded) => onBytes(loaded, total))
    : await response.arrayBuffer()
  failure.kind = 'integrity'
  const actual = await digest(bytes)
  const stored = bytes.byteLength === expected.bytes && actual === expected.sha256
  const delivered =
    path.endsWith('.gz') &&
    bytes.byteLength === expected.contentBytes &&
    actual === expected.contentSha256
  if (!stored && !delivered) {
    throw new Error(`Release asset mismatch: ${path}. Refresh and retry.`)
  }
  return { bytes: new Uint8Array(bytes), stored, contentBytes: expected.contentBytes }
}

/** Reads a body into one buffer, reporting the bytes received so far. */
async function readCounted(response, onBytes) {
  const chunks = []
  let received = 0
  const reader = response.body.getReader()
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

/**
 * Inflates into one buffer of the manifest's inflated size, so a large asset never exists as
 * a list of chunks and a second whole copy at once.
 */
async function inflate(bytes, size) {
  const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip')).getReader()
  const inflated = new Uint8Array(size)
  let offset = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) {
      break
    }
    if (offset + value.byteLength > size) {
      throw new Error('larger than the release says')
    }
    inflated.set(value, offset)
    offset += value.byteLength
  }
  if (offset !== size) {
    throw new Error('smaller than the release says')
  }
  return inflated
}

async function releaseJson(path) {
  return JSON.parse(new TextDecoder().decode(await releaseAsset(path)))
}

/** Checks the release the host passed to `initialize` and this worker's own script. */
async function acceptRelease(data, workerPath) {
  release = data.release
  if (release?.schemaVersion !== 2 || !Array.isArray(release.assets)) {
    throw new Error('Release manifest is incompatible. Refresh and retry.')
  }
  await releaseAsset(workerPath)
  report('release-ready', { releaseId: release.releaseId })
  cardImages = JSON.parse(
    new TextDecoder().decode(await releaseAsset('catalog/card-images.json.gz', true)),
  )
}

/**
 * Downloads the catalog archive, identity index and card-name index, checks each against the
 * catalog manifest, hands them to the runtime as files, and initializes the engine's catalog.
 * Answers the catalog version.
 */
async function installCatalog(addFile, removeFile) {
  const manifest = await releaseJson('catalog/manifest.json')
  report('catalog-download-start', {
    bytes:
      manifest.archive.compressedBytes +
      (manifest.index?.bytes ?? 0) +
      (manifest.cardNames?.bytes ?? 0),
  })
  const resource = async (name, expectedSha256) => {
    const bytes = await releaseAsset(`catalog/${name}`, name.endsWith('.gz'))
    const file = name.endsWith('.gz') ? name.slice(0, -3) : name
    if ((await digest(bytes)) !== expectedSha256) {
      throw new Error(`Catalog checksum mismatch: ${file}`)
    }
    const path = `/str/${file}`
    addFile(path, bytes)
    return { path, bytes: bytes.byteLength }
  }
  const archive = await resource(manifest.archive.file, manifest.archive.sha256)
  const index = manifest.index && (await resource(manifest.index.file, manifest.index.sha256))
  let cardNames = null
  if (manifest.cardNames) {
    try {
      cardNames = await resource(manifest.cardNames.file, manifest.cardNames.sha256)
    } catch (error) {
      report('card-name-index-unavailable', String(error))
    }
  }
  report('catalog-assets-ready', { indexed: Boolean(index) })
  const destination = `/files/browser-engine/${manifest.archive.sha256}`
  const version =
    index && cardNames
      ? await runtime.initializeWithCardNames(
          archive.path,
          destination,
          index.path,
          manifest.archive.sha256,
          true,
          cardNames.path,
        )
      : index
        ? await runtime.initializeIndexed(
            archive.path,
            destination,
            index.path,
            manifest.archive.sha256,
            true,
          )
        : await runtime.initialize(archive.path, destination)
  if (!version) {
    throw new Error('Catalog initialization failed; see engine error')
  }
  ;[archive, index, cardNames].filter(Boolean).forEach((asset) => removeFile(asset.path))
  report('initialized', version)
  return version
}

/**
 * Announces the worker and starts taking commands. `version` names the runtime; `loadError` is
 * the message for an `initialize` that cannot run at all; `resources()` adds the runtime's own
 * diagnostic resources to a failed initialization; and `load(data)` loads the runtime for
 * `initialize`, answering `{ runtime, addFile, removeFile, failureDiagnostic? }`.
 */
function startWorker(worker) {
  engineWorker = worker
  report('worker-online', { runtimeReady: !worker.loadError, runtimeVersion: worker.version })
  onmessage = ({ data }) => {
    if (data?.type === 'warmup') {
      warmupRunning = data.running === true
      return
    }
    if (data?.type === 'heartbeat') {
      postMessage({ event: 'heartbeat', data: { nonce: data.nonce }, at: performance.now() })
      return
    }
    if (data?.type === 'failure-diagnostic') {
      // Bypass the queue: the active receive may never return.
      if (diagnosticWake) {
        diagnosticWake()
      } else {
        let snapshot = { runtime: 'unavailable' }
        try {
          snapshot = runtimeFailureDiagnostic ? JSON.parse(runtimeFailureDiagnostic()) : snapshot
        } catch {
          /* A module that has trapped may not answer; report it as unavailable. */
        }
        report('failure-diagnostic', snapshot)
      }
      return
    }
    const enqueuedAt = performance.now()
    commandQueue = commandQueue.then(() => dispatch(data, enqueuedAt))
  }
}

async function dispatch(data, enqueuedAt) {
  if (data.id != null) {
    report('command-start', {
      id: data.id,
      type: data.type,
      queueDurationMs: Math.max(0, Math.round(performance.now() - enqueuedAt)),
    })
  }
  commandError = null
  hostedFailure = null
  try {
    let result
    switch (data.type) {
      case 'initialize': {
        initializationObservation = {
          commandId: data.id,
          generation: data.generation,
          origin: performance.now(),
          started: 0,
          completed: 0,
        }
        initializeMark('initializing')
        if (engineWorker.loadError) {
          throw new Error(engineWorker.loadError)
        }
        const engine = await engineWorker.load(data)
        runtime = engine.runtime
        runtimeFailureDiagnostic = engine.failureDiagnostic ?? null
        result = await installCatalog(engine.addFile, engine.removeFile)
        break
      }
      case 'start': {
        const args = [
          data.deck1,
          data.deck2,
          data.seed ?? 42,
          data.matchId ?? '',
          data.gameType ?? 'constructed',
          data.puzzleId ?? '',
          data.puzzleText ?? '',
        ]
        // Only a runtime with an AI decision limit receives one.
        if (data.aiTimeoutSeconds != null) {
          args.push(data.aiTimeoutSeconds)
        }
        startingMatchId = data.matchId ?? null
        let response
        try {
          response = await runtime.start(...args)
        } finally {
          startingMatchId = null
        }
        if (!response) {
          throw new Error('Match launch failed; see engine error')
        }
        result = JSON.parse(response)
        if (result.deckRejected) {
          break
        }
        activeMatchId = result.matchId
        report('started', result)
        break
      }
      case 'send':
        if (
          !(data.silent
            ? await runtime.receiveSilently(data.payload)
            : await runtime.receive(data.payload))
        ) {
          throw new Error('Game action failed')
        }
        break
      case 'metadata':
        result = JSON.parse(await runtime.metadata(data.ids.join(',')))
        for (const card of Object.values(result)) {
          const name = card.name
            .replace(/ Token$/, '')
            .trim()
            .toLowerCase()
          card.imageUrl =
            cardImages[`${card.isToken && card.types !== 'Dungeon' ? 1 : 0}:${name}`]?.[0] ?? null
          delete card.isToken
        }
        break
      case 'decklist': {
        const response = await runtime.decklist(
          data.text,
          data.gameType ?? '',
          data.import === true,
        )
        if (!response) {
          throw new Error('Decklist check failed; see engine error')
        }
        result = JSON.parse(response)
        break
      }
      case 'validate-puzzle':
        result = JSON.parse(await runtime.validatePuzzle(data.text))
        break
      case 'advice':
        result = JSON.parse(await runtime.advice())
        break
      case 'draft':
      case 'draft-complete':
      case 'sealed': {
        const request = JSON.stringify(data.request)
        const response =
          data.type === 'draft'
            ? await runtime.draft(request)
            : data.type === 'draft-complete'
              ? await runtime.draftComplete(request)
              : await runtime.sealed(request)
        if (!response) {
          throw new Error('Limited request failed; see engine error')
        }
        result = JSON.parse(response)
        break
      }
      case 'memory':
        result = {
          ...JSON.parse(await runtime.memory()),
          memoryMeasurementAvailable: true,
        }
        report('memory', result)
        break
      case 'close':
        if (!(await runtime.close())) {
          throw new Error('Match close failed; see engine error')
        }
        activeMatchId = null
        break
    }
    if (data.id != null) {
      report('reply', { id: data.id, result })
    }
  } catch (error) {
    const message =
      engineWorker.loadError && data.type === 'initialize'
        ? engineWorker.loadError
        : String(commandError ?? errorText(error))
    if (data.id != null) {
      report('command-error', { type: data.type, message })
      report('reply', { id: data.id, error: message, ...(hostedFailure ? { hostedFailure } : {}) })
    } else if (activeMatchId) {
      report('match-error', JSON.stringify([activeMatchId, message]))
    } else {
      report('command-error', { type: data.type, message })
    }
  }
}
