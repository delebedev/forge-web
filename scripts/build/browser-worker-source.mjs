import { fileURLToPath } from 'node:url'
import { build } from 'vite'

const root = fileURLToPath(new URL('../../', import.meta.url))

/**
 * The engine worker as released: `src/engine/worker/wasm-worker/engine-worker.ts` and what it
 * imports, compiled into one classic script, since a worker started from a release URL cannot
 * be a module everywhere.
 */
export async function workerSource() {
  const result = await build({
    configFile: false,
    root,
    logLevel: 'warn',
    resolve: { alias: { '@engine': `${root}src/engine`, '@shared': `${root}src/shared` } },
    build: {
      write: false,
      minify: false,
      target: 'es2022',
      lib: {
        entry: `${root}src/engine/worker/wasm-worker/engine-worker.ts`,
        formats: ['iife'],
        name: 'engineWorker',
      },
    },
  })
  const [output] = Array.isArray(result) ? result : [result]
  return output.output[0].code
}
