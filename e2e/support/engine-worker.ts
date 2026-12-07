/** CheerpJ's engine worker script URL. */
export const CHEERPJ_WORKER = /\/engine-worker\.js(?:$|\?)/

/** The Wasm engine worker script URL. */
export const WASM_WORKER = /\/engine-wasm-worker\.js(?:$|\?)/

/** The engine worker's script URL, CheerpJ's `engine-worker.js` or Wasm's `engine-wasm-worker.js`. */
export const ENGINE_WORKER = /\/engine(?:-wasm)?-worker\.js(?:$|\?)/
