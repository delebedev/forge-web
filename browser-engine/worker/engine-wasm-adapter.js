// The one place that knows the Wasm module's own interface. The release build puts it between
// `engine-worker-common.js` and `engine-wasm-worker.js`.
//
// The module's interface: its loader script, run with `importScripts`, defines `TeaVM`, and
// `TeaVM.wasmGC.load(bytes)` loads the module from its uncompressed bytes, rejecting a module
// the browser cannot compile. Its exports: `main([])`, called once to start the runtime;
// `setListener((event, data) => ...)`, both strings, with the engine's event names
// (`error`, `frame`, `closed`, `failure-diagnostic`, `ai-timeout`, ...); synchronous `addFile(path, bytes)`, with the bytes as a string of one char per
// byte, `removeFile(path)` and `failureDiagnostic()`, which answers the snapshot JSON; and one
// export per facade command, with the facade's arguments, answering a promise of a string: `""`
// for a failure it has reported as `error`. `start` takes a trailing `aiTimeoutSeconds`, 0 for
// Forge's default. A command promise rejects only when the module itself fails (a trap).
//
// `instantiateEngine(moduleBytes, emit)` loads and starts the module, routes its events to
// `emit(event, data)`, and answers the engine facade described in `engine-worker-common.js`,
// plus `addFile`, `removeFile` and `failureDiagnostic`.
/* exported instantiateEngine */

// The facade methods whose callers expect a boolean. The module answers every command with a
// string, and `""` for a failure it has reported as `error`.
const WASM_BOOLEAN_COMMANDS = new Set(['receive', 'receiveSilently', 'close'])
const WASM_COMMANDS = [
  'initialize',
  'initializeIndexed',
  'initializeWithCardNames',
  'start',
  'receive',
  'receiveSilently',
  'metadata',
  'decklist',
  'validatePuzzle',
  'draft',
  'draftComplete',
  'sealed',
  'advice',
  'close',
  'memory',
]

/**
 * The module's `addFile` takes a file's bytes as a string of one char per byte: the module copies a
 * string in bulk, but reads a typed array one element at a time.
 */
function binaryString(bytes) {
  const parts = []
  for (let offset = 0; offset < bytes.length; offset += 32768) {
    parts.push(String.fromCharCode.apply(null, bytes.subarray(offset, offset + 32768)))
  }
  return parts.join('')
}

async function instantiateEngine(moduleBytes, emit) {
  if (typeof globalThis.TeaVM?.wasmGC?.load !== 'function') {
    throw new Error('The Wasm engine loader did not define TeaVM')
  }
  const { exports: engine } = await globalThis.TeaVM.wasmGC.load(moduleBytes)
  engine.main([])
  engine.setListener((event, data) => emit(event, data))
  // A command rejects only when the module itself failed (a trap). Nothing can run after that,
  // so every later command fails with the same cause instead of entering a broken module.
  let trap = null
  const facade = {
    addFile: (path, bytes) => engine.addFile(path, binaryString(bytes)),
    removeFile: (path) => engine.removeFile(path),
    failureDiagnostic: () => engine.failureDiagnostic(),
  }
  for (const name of WASM_COMMANDS) {
    facade[name] = async (...args) => {
      if (trap) {
        throw trap
      }
      let result
      try {
        result = await engine[name](...args)
      } catch (error) {
        trap = error
        throw error
      }
      return WASM_BOOLEAN_COMMANDS.has(name)
        ? result != null && result !== false && result !== '' && result !== 'false'
        : result
    }
  }
  // `start` always takes the AI limit; 0 keeps Forge's default.
  const start = facade.start
  facade.start = (...args) => start(...args.slice(0, 7), args[7] ?? 0)
  return facade
}
