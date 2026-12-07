// The one place that knows the Wasm module's own interface (browser-engine/README.md, "Wasm
// module interface"). The release build puts it between `engine-worker-common.js` and
// `engine-wasm-worker.js`.
//
// The module's loader script, already run with `importScripts`, defines `TeaVM`.
// `instantiateEngine(moduleBytes, emit)` loads the module from its uncompressed bytes, starts
// it once, routes its events to `emit(event, data)`, and answers the engine facade described
// in `engine-worker-common.js`, plus `addFile`, `removeFile` and `failureDiagnostic`.

// The facade methods that answer success as a boolean on CheerpJ. The module answers every
// command with a string, and `""` for a failure it has reported as `error`.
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
    addFile: (path, bytes) => engine.addFile(path, bytes),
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
      return WASM_BOOLEAN_COMMANDS.has(name) ? result !== '' && result !== 'false' : result
    }
  }
  // `start` always takes the AI limit; 0 keeps Forge's default.
  const start = facade.start
  facade.start = (...args) => start(...args.slice(0, 7), args[7] ?? 0)
  return facade
}
