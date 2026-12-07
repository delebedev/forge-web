// The CheerpJ engine worker. The release build puts `engine-worker-common.js` in front of this
// file; see that file for the protocol.
/* global nativeFetch, countedFetch, downloadedBytes, releaseRequests, warmupRunning,
   rebuildable, rebuilt, noteDownloaded, noteHostedFailure, report, acceptRelease, releaseJson,
   awaitFailureDiagnostic, runtimeEvent, release, releaseAsset, initializeMark, startWorker */

const runtimeVersion = '4.3'
// The hosted runtime retries a rejected fetch but waits forever on one that stops sending
// bytes. Its pending requests are sent again after FETCH_STALL_MS with no download activity:
// no worker bytes, no release asset request outstanding and no lobby warmup running. A
// release asset request may be held while the lobby warmup downloads the same file, so it
// counts as activity and is never interrupted.
const FETCH_STALL_MS = 15_000
const FETCH_ATTEMPTS = 3
// A stall timer this late means the worker was suspended or busy, not that bytes stopped.
const STALL_TIMER_LATENESS_MS = 5_000

class DownloadStalled extends Error {}

function hostedRuntimeUrl(url) {
  try {
    const parsed = new URL(url)
    return parsed.origin === 'https://cjrtnc.leaningtech.com' ? parsed : null
  } catch {
    return null
  }
}

/**
 * Reads a hosted runtime body under the stall deadline, so no reader waits on a dead connection.
 * `received.status` keeps the response status once headers arrive, also when the body then fails.
 */
async function stallGuardedFetch(request, received) {
  const controller = new AbortController()
  let timer
  const arm = () => {
    const seen = downloadedBytes
    const armedAt = performance.now()
    timer = setTimeout(() => {
      const late = performance.now() - armedAt - FETCH_STALL_MS > STALL_TIMER_LATENESS_MS
      if (downloadedBytes === seen && releaseRequests === 0 && !warmupRunning && !late) {
        controller.abort(new DownloadStalled())
      } else {
        arm()
      }
    }, FETCH_STALL_MS)
  }
  arm()
  try {
    const response = await nativeFetch(new Request(request, { signal: controller.signal }))
    received.status = response.status
    if (!rebuildable(response)) {
      return response
    }
    const chunks = []
    if (response.body) {
      const reader = response.body.getReader()
      for (;;) {
        const { done, value } = await reader.read()
        if (done) {
          break
        }
        chunks.push(value)
        noteDownloaded(value.byteLength)
      }
    }
    return rebuilt(response, new Blob(chunks))
  } catch (error) {
    throw controller.signal.aborted ? new DownloadStalled() : error
  } finally {
    clearTimeout(timer)
  }
}

async function guardedFetch(input, init) {
  // A caller's own Request, signal or non-GET method keeps the native behaviour.
  if (input instanceof Request || init?.signal || (init?.method ?? 'GET') !== 'GET') {
    return nativeFetch(input, init)
  }
  const hosted = hostedRuntimeUrl(String(input))
  if (!hosted) {
    return countedFetch(input, init)
  }
  const request = new Request(input, init ?? undefined)
  for (let attempt = 1; ; attempt++) {
    const received = { status: 0 }
    try {
      const response = await stallGuardedFetch(request, received)
      if (response.status >= 400) {
        noteHostedFailure(hosted.pathname, response.status)
      }
      return response
    } catch (error) {
      if (!(error instanceof DownloadStalled)) {
        // Status 0 only when no response arrived, as for a network error or a blocked host.
        noteHostedFailure(hosted.pathname, received.status)
        throw error
      }
      if (attempt === FETCH_ATTEMPTS) {
        report('download-stalled', { path: hosted.pathname, attempts: attempt })
        throw new TypeError('Download stalled')
      }
    }
  }
}

if (nativeFetch) {
  globalThis.fetch = guardedFetch
}

let loadError = ''
try {
  importScripts(`https://cjrtnc.leaningtech.com/${runtimeVersion}/loader.js`)
} catch {
  loadError =
    'The game runtime could not load. Check whether your browser or an extension blocks cjrtnc.leaningtech.com, then retry or use another browser.'
}

const MAX_HOSTED_RESOURCES = 8
function hostedResources() {
  const completedHosted = []
  let truncated = false
  try {
    // Completed entries only. Hidden cross-origin status is unknown, not success.
    for (const entry of performance.getEntriesByType('resource')) {
      const url = new URL(entry.name)
      if (
        url.origin !== 'https://cjrtnc.leaningtech.com' ||
        !url.pathname.startsWith(`/${runtimeVersion}/`) ||
        url.pathname.length > 240 ||
        !/^\/[a-zA-Z0-9_./-]+$/.test(url.pathname)
      ) {
        continue
      }
      if (completedHosted.length === MAX_HOSTED_RESOURCES) {
        truncated = true
        break
      }
      completedHosted.push({
        path: url.pathname,
        status: entry.responseStatus > 0 ? entry.responseStatus : undefined,
        workerStartMs: Math.max(0, Math.round(entry.startTime)),
        durationMs: Math.max(0, Math.round(entry.duration)),
      })
    }
  } catch {
    /* Resource Timing is optional and may hide cross-origin details. */
  }
  return { completedHosted, truncated }
}

async function loadEngine(data) {
  await acceptRelease(data, 'web/engine-worker.js')
  const preloadResources = await releaseJson('web/runtime-preload.json')
  await cheerpjInit({
    version: 17,
    preloadResources,
    natives: {
      Java_forge_web_browser_runtime_BrowserCallbacks_awaitFailureDiagnostic: async () =>
        awaitFailureDiagnostic(),
      Java_forge_web_browser_runtime_BrowserCallbacks_emit: async (_lib, event, value) =>
        runtimeEvent(event, value),
    },
  })
  report('runtime-ready')
  const jars = await releaseJson('lib/classpath.json')
  let jarBytes = 0
  const totalJarBytes = jars.reduce(
    (total, name) => total + release.assets.find((asset) => asset.path === `lib/${name}`).bytes,
    0,
  )
  const classpath = await Promise.all(
    jars.map(async (name, index) => {
      const bytes = await releaseAsset(`lib/${name}`)
      jarBytes += bytes.byteLength
      report('jars-progress', { loadedBytes: jarBytes, totalBytes: totalJarBytes })
      const path = `/str/browser-library-${index}.jar`
      cheerpOSAddStringFile(path, bytes)
      return path
    }),
  )
  initializeMark('jars-ready', { count: jars.length, bytes: jarBytes })
  const library = await cheerpjRunLibrary(classpath.join(':'))
  initializeMark('library-return')
  const runtime = await library.forge.web.browser.runtime.BrowserRuntime
  initializeMark('facade-ready')
  return { runtime, addFile: cheerpOSAddStringFile, removeFile: cheerpOSRemoveStringFile }
}

startWorker({ version: runtimeVersion, loadError, resources: hostedResources, load: loadEngine })
