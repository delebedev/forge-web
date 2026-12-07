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
   instantiateEngine, runtimeEvent, initializeMark, startWorker */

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

  const totalBytes = release.assets.find((asset) => asset.path === entry.module)?.bytes ?? 0
  let moduleBytes = await releaseAsset(entry.module, true, (loadedBytes) =>
    report('module-progress', { loadedBytes, totalBytes }),
  )
  const engine = await instantiateEngine(moduleBytes, runtimeEvent)
  moduleBytes = null
  report('runtime-ready')
  initializeMark('facade-ready')
  return {
    runtime: engine,
    addFile: (path, bytes) => engine.addFile(path, bytes),
    removeFile: (path) => engine.removeFile(path),
    failureDiagnostic: () => engine.failureDiagnostic(),
  }
}

startWorker({ version: runtimeVersion, load: loadEngine })
