import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const directory = fileURLToPath(new URL('../../browser-engine/worker/', import.meta.url))

/** The files each released worker script is made of, in order. */
export const WORKER_PARTS = {
  'engine-worker.js': ['engine-worker-common.js', 'engine-worker.js'],
  'engine-wasm-worker.js': [
    'engine-worker-common.js',
    'engine-wasm-adapter.js',
    'engine-wasm-worker.js',
  ],
}

/** A worker script as released: its parts joined, so it stays one classic script. */
export function workerSource(name) {
  const parts = WORKER_PARTS[name]
  if (!parts) {
    throw new Error(`Unknown worker: ${name}`)
  }
  return parts.map((part) => readFileSync(directory + part, 'utf8')).join('\n')
}
