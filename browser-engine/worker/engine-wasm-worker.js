// The Wasm engine worker. The release build puts `engine-worker-common.js` and
// `engine-wasm-adapter.js` in front of this file; see them for the protocol and the module
// interface.
//
// The manifest's `runtimes.wasm` entry names the module (`module`, gzip-compressed) and its
// loader script (`loader`). Both are checked against the manifest like every release asset.
// `releaseAsset` inflates the module into one buffer of the manifest's size and lets go of the
// compressed bytes, so the worker holds at most the compressed module and one uncompressed copy,
// and it drops its reference to that copy once the module is loaded.
/* global nativeFetch, countedFetch, acceptRelease, release, releaseAsset, report,
   instantiateEngine, runtimeEvent, initializeMark, startWorker, PROGRESS_INTERVAL_MS */

const runtimeVersion = 'wasm'

if (nativeFetch) {
  globalThis.fetch = countedFetch
}

async function loadEngine(data) {
  await acceptRelease(data, 'web/engine-wasm-worker.js')
  const entry = release.runtimes?.wasm
  if (typeof entry?.module !== 'string' || typeof entry?.loader !== 'string') {
    throw new Error('The release names no Wasm engine module. Refresh and retry.')
  }

  const loaderUrl = URL.createObjectURL(
    new Blob([await releaseAsset(entry.loader)], { type: 'text/javascript' }),
  )
  try {
    importScripts(loaderUrl)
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
  let moduleBytes = await releaseAsset(entry.module, true, (loadedBytes, totalBytes) => {
    loaded = loadedBytes
    total = totalBytes
    progress()
  })
  progress(true)
  const engine = await instantiateEngine(moduleBytes, runtimeEvent)
  moduleBytes = null
  report('runtime-ready')
  initializeMark('facade-ready')
  return {
    runtime: engine,
    addFile: engine.addFile,
    removeFile: engine.removeFile,
    failureDiagnostic: engine.failureDiagnostic,
  }
}

startWorker({ version: runtimeVersion, load: loadEngine })
