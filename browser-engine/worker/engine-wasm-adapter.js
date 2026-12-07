// The one place that knows the Wasm module's own interface. The release build puts it between
// `engine-worker-common.js` and `engine-wasm-worker.js`.
//
// `instantiateEngine(response, host)` compiles and instantiates the module from `response`, a
// `Response` whose body is the inflated module with the `application/wasm` type, and answers
// the engine facade described in `engine-worker-common.js`, plus `addFile(path, bytes)` and
// `removeFile(path)` for the catalog files. `host.emit(event, value)` takes the engine's events
// (frames, errors, `ai-timeout`) and `host.awaitFailureDiagnostic()` resolves when the host
// asks for a failure diagnostic.
//
// The module's loader script, already run with `importScripts`, defines `ForgeWasmEngine`.

async function instantiateEngine(response, host) {
  if (typeof globalThis.ForgeWasmEngine?.instantiate !== 'function') {
    throw new Error('The Wasm engine loader did not define ForgeWasmEngine')
  }
  return globalThis.ForgeWasmEngine.instantiate(response, host)
}
