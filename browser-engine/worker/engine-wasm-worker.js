// The Wasm engine worker. The release build puts `engine-worker-common.js` and
// `engine-wasm-adapter.js` in front of this file; see them for the protocol and the module
// interface.
//
// The manifest's `runtimes.wasm` entry names the module (`module`, gzip-compressed) and its
// loader script (`loader`). Both are checked against the manifest like every release asset.
// The module is inflated into one buffer of the size the manifest gives, so the worker holds
// at most the compressed bytes and one uncompressed copy, and drops its references to both
// once the module is instantiated.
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

  const asset = release.assets.find((candidate) => candidate.path === entry.module)
  let compressed = await releaseAsset(entry.module, false, (loadedBytes) =>
    report('module-progress', { loadedBytes, totalBytes: asset?.bytes ?? 0 }),
  )
  // A server that already inflated the `.gz` delivers the module itself, which starts `\0asm`.
  let moduleBytes =
    compressed[0] === 0x1f && compressed[1] === 0x8b
      ? await inflateModule(compressed, asset?.contentBytes)
      : compressed
  compressed = null
  const engine = await instantiateEngine(moduleBytes, runtimeEvent)
  moduleBytes = null
  runtime = engine
  runtimeFailureDiagnostic = () => engine.failureDiagnostic()
  report('runtime-ready')
  initializeMark('facade-ready')
  return installCatalog(
    (path, bytes) => engine.addFile(path, bytes),
    (path) => engine.removeFile(path),
  )
}

/** The module inflated into one buffer of the manifest's content size, when it has one. */
async function inflateModule(compressed, size) {
  try {
    if (!size) {
      return await inflate(compressed)
    }
    const bytes = new Uint8Array(size)
    let offset = 0
    const reader = inflatedStream(compressed).getReader()
    for (;;) {
      const { done, value } = await reader.read()
      if (done) {
        break
      }
      if (offset + value.byteLength > size) {
        throw new Error('the module is larger than the release says')
      }
      bytes.set(value, offset)
      offset += value.byteLength
    }
    if (offset !== size) {
      throw new Error('the module is smaller than the release says')
    }
    return bytes
  } catch (error) {
    throw new Error(`The engine module could not be decompressed: ${errorText(error)}`)
  }
}

startWorker(runtimeVersion)
