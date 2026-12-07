import { createHash } from 'node:crypto'
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { constants, gunzipSync, gzipSync } from 'node:zlib'
import { workerSource } from './browser-worker-source.mjs'

const root = fileURLToPath(new URL('../..', import.meta.url))
const output = join(root, 'public/browser-engine')
const objects = join(output, 'objects')

// The Wasm engine module and its loader script, when this build has them.
const wasmInput = process.env['FORGE_WEB_WASM_ENGINE_DIR'] ?? join(root, 'browser-engine/build/wasm')
const WASM_MODULE = 'wasm/engine-wasm.wasm.gz'
const WASM_LOADER = 'wasm/engine-wasm-runtime.js'

rmSync(objects, { recursive: true, force: true })
rmSync(join(output, 'wasm'), { recursive: true, force: true })
rmSync(join(output, 'web/engine-wasm-worker.js'), { force: true })

mkdirSync(join(output, 'web'), { recursive: true })
writeFileSync(join(output, 'web/engine-worker.js'), workerSource('engine-worker.js'))
cpSync(
  join(root, 'browser-engine/worker/runtime-preload.json'),
  join(output, 'web/runtime-preload.json'),
)

const wasmModule = ['engine-wasm.wasm.gz', 'engine-wasm.wasm']
  .map((name) => join(wasmInput, name))
  .find((path) => existsSync(path))
const wasmLoader = join(wasmInput, 'engine-wasm-runtime.js')
const hasWasm = Boolean(wasmModule) && existsSync(wasmLoader)
// `release:build` and CI pass --require-wasm, so a published release carries the Wasm runtime;
// `browser:assets` alone builds a CheerpJ-only release unless `bun run engine:wasm` ran before.
if (
  process.argv.includes('--require-wasm') &&
  process.env['FORGE_WEB_WASM_ENGINE_DIR'] &&
  resolve(wasmInput) !== resolve(root, 'browser-engine/build/wasm')
) {
  // `release:build` compiles into browser-engine/build/wasm; shipping another directory would
  // publish a module this build did not compile.
  throw new Error('--require-wasm ships the module engine:wasm built; unset FORGE_WEB_WASM_ENGINE_DIR')
}
if (process.argv.includes('--require-wasm') && !hasWasm) {
  throw new Error(`No Wasm module in ${wasmInput}; run \`bun run engine:wasm\` first`)
}
if (hasWasm) {
  mkdirSync(join(output, 'wasm'), { recursive: true })
  const module = readFileSync(wasmModule)
  // The production origin does not compress, so the module ships gzip-compressed and the
  // worker inflates it.
  writeFileSync(
    join(output, WASM_MODULE),
    wasmModule.endsWith('.gz')
      ? module
      : gzipSync(module, { level: constants.Z_BEST_COMPRESSION }),
  )
  cpSync(wasmLoader, join(output, WASM_LOADER))
  writeFileSync(join(output, 'web/engine-wasm-worker.js'), workerSource('engine-wasm-worker.js'))
}

function files(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name)
    return entry.isDirectory() ? files(path) : [path]
  })
}

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex')
}

function revision(directory) {
  return execFileSync('git', ['-C', directory, 'rev-parse', 'HEAD'], {
    encoding: 'utf8',
  }).trim()
}

const assets = files(output)
  .filter((path) => !path.endsWith('/release.json'))
  .map((path) => {
    const bytes = readFileSync(path)
    const hash = sha256(bytes)
    const asset = {
      path: relative(output, path),
      url: `/browser-engine/objects/${hash}/${path.split('/').at(-1)}`,
      bytes: statSync(path).size,
      sha256: hash,
    }
    if (path.endsWith('.gz')) {
      const content = gunzipSync(bytes)
      return { ...asset, contentBytes: content.byteLength, contentSha256: sha256(content) }
    }
    return asset
  })
  .sort((left, right) => left.path.localeCompare(right.path))

for (const asset of assets) {
  const target = join(output, asset.url.replace('/browser-engine/', ''))
  mkdirSync(join(target, '..'), { recursive: true })
  cpSync(join(output, asset.path), target)
}

const classpath = JSON.parse(readFileSync(join(output, 'lib/classpath.json'), 'utf8'))
const catalog = JSON.parse(readFileSync(join(output, 'catalog/manifest.json'), 'utf8'))
const catalogStartup = [
  'catalog/manifest.json',
  ...[catalog.archive, catalog.index, catalog.cardNames]
    .filter(Boolean)
    .map((entry) => `catalog/${entry.file}`),
]
const startupAssets = [
  'web/engine-worker.js',
  'web/runtime-preload.json',
  'catalog/card-images.json.gz',
  'lib/classpath.json',
  ...classpath.map((name) => `lib/${name}`),
  ...catalogStartup,
]
const wasmStartupAssets = hasWasm
  ? [
      'web/engine-wasm-worker.js',
      'catalog/card-images.json.gz',
      WASM_LOADER,
      WASM_MODULE,
      ...catalogStartup,
    ]
  : []
// The product UI loads the card index lazily on the main thread, so it is not a startup asset.
for (const path of [...startupAssets, ...wasmStartupAssets, 'catalog/card-index.json.gz']) {
  if (!assets.some((asset) => asset.path === path)) {
    throw new Error(`Missing release asset: ${path}`)
  }
}

const release = {
  // Additive within schema 2: tabs from the previous deployment ignore `runtimes` and keep
  // reading the top-level CheerpJ worker and `startupAssets`.
  schemaVersion: 2,
  frontendCommit: revision(root),
  leylineCommit: revision(join(root, 'leyline')),
  forgeCommit: revision(join(root, 'leyline/forge')),
  assets,
  startupAssets,
  runtimes: {
    cheerpj: { worker: 'web/engine-worker.js', startupAssets },
    // Without the module this release runs CheerpJ only.
    ...(hasWasm
      ? {
          wasm: {
            worker: 'web/engine-wasm-worker.js',
            startupAssets: wasmStartupAssets,
            module: WASM_MODULE,
            loader: WASM_LOADER,
          },
        }
      : {}),
  },
}
const releaseId = sha256(JSON.stringify(release))
writeFileSync(
  join(output, 'release.json'),
  `${JSON.stringify({ ...release, releaseId }, null, 2)}\n`,
)
console.log(releaseId)
