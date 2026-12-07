// The Wasm engine worker. The release build puts `engine-worker-common.js` and
// `engine-wasm-adapter.js` in front of this file; see them for the protocol and the module
// interface.
//
// The manifest's `runtimes.wasm` entry names the module (`module`, gzip-compressed) and its
// loader script (`loader`). Both are checked against the manifest like every release asset. The
// module is inflated as a stream straight into compilation, so the worker holds the compressed
// bytes and never a second whole copy of the raw module, and drops both once instantiated.
const runtimeVersion = 'wasm'

if (nativeFetch) {
  globalThis.fetch = countedFetch
}

async function initializeEngine(data) {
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
  let compressed = await releaseAsset(entry.module, false, (loadedBytes) =>
    report('module-progress', { loadedBytes, totalBytes }),
  )
  // A server that inflated the `.gz` delivers the module itself, which starts with `\0asm`.
  const gzip = compressed[0] === 0x1f && compressed[1] === 0x8b
  // Compilation sees a broken stream only as an unreadable body; keep the real cause.
  let inflateError = null
  const body = gzip
    ? watchInflate(inflatedStream(compressed), (error) => (inflateError = error))
    : compressed
  compressed = null
  try {
    runtime = await instantiateEngine(
      new Response(body, { headers: { 'content-type': 'application/wasm' } }),
      { emit: runtimeEvent, awaitFailureDiagnostic },
    )
  } catch (error) {
    throw inflateError
      ? new Error(`The engine module could not be decompressed: ${errorText(inflateError)}`)
      : error
  }
  report('runtime-ready')
  initializeMark('facade-ready')
  return installCatalog(
    (path, bytes) => runtime.addFile(path, bytes),
    (path) => runtime.removeFile(path),
  )
}

/** Passes the inflated stream through, noting why it failed if it does. */
function watchInflate(stream, onError) {
  const reader = stream.getReader()
  return new ReadableStream({
    async pull(controller) {
      try {
        const { done, value } = await reader.read()
        if (done) {
          controller.close()
        } else {
          controller.enqueue(value)
        }
      } catch (error) {
        onError(error)
        controller.error(error)
      }
    },
    cancel(reason) {
      return reader.cancel(reason)
    },
  })
}

startWorker(runtimeVersion)
