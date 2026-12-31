import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { engineId, releaseAsset, releaseFiles } from './browser-release-objects.mjs'
import { workerSource } from './browser-worker-source.mjs'

const root = fileURLToPath(new URL('../..', import.meta.url))
const output = join(root, 'client/public/browser-engine')
const objects = join(output, 'objects')

// The Wasm engine module and its loader script, as the same build's wasmModule compiled them; the build
// fails without them. Run through `bun run browser:assets`.
const wasmInput = join(root, 'browser-engine/build/wasm')
const WASM_MODULE = 'wasm/engine-wasm.wasm.br'
const WASM_LOADER = 'wasm/engine-wasm-runtime.js'

rmSync(objects, { recursive: true, force: true })
rmSync(join(output, 'wasm'), { recursive: true, force: true })
rmSync(join(output, 'web'), { recursive: true, force: true })
rmSync(join(output, 'releases'), { recursive: true, force: true })
// Earlier releases shipped the engine as jars; a checkout that built one still has them.
rmSync(join(output, 'lib'), { recursive: true, force: true })

// wasmModule writes the module gzip-compressed; the release ships it brotli-encoded (browser-release-objects.mjs).
const wasmModule = join(wasmInput, 'engine-wasm.wasm.gz')
const wasmLoader = join(wasmInput, 'engine-wasm-runtime.js')
if (!existsSync(wasmModule) || !existsSync(wasmLoader)) {
  throw new Error(`No Wasm module in ${wasmInput}; run \`bun run browser:assets\``)
}
mkdirSync(join(output, 'wasm'), { recursive: true })
mkdirSync(join(output, 'web'), { recursive: true })
cpSync(wasmModule, join(output, 'wasm/engine-wasm.wasm.gz'))
cpSync(wasmLoader, join(output, WASM_LOADER))
writeFileSync(join(output, 'web/engine-wasm-worker.js'), await workerSource())

function files(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name)
    return entry.isDirectory() ? files(path) : [path]
  })
}

function revision(directory) {
  return execFileSync('git', ['-C', directory, 'rev-parse', 'HEAD'], {
    encoding: 'utf8',
  }).trim()
}

// Every gzip file ships brotli-encoded (browser-release-objects.mjs). Encodings are kept in the build directory
// by content, so an unchanged file is not encoded again. A `.br` file in the tree is an earlier build's output.
const releaseObjects = await releaseFiles(
  files(output)
    .filter((path) => !path.endsWith('/release.json') && !path.endsWith('.br'))
    .map((path) => ({ path: relative(output, path), bytes: readFileSync(path) })),
  join(root, 'browser-engine/build/release-brotli'),
)
const assets = releaseObjects
  .map((file) => {
    const asset = releaseAsset(file)
    // The site serves the object path; the publishers check each asset at its plain path
    // (tools/release/check-release-assets.mjs), so the release carries both.
    for (const path of [asset.url.replace('/browser-engine/', ''), asset.path]) {
      const target = join(output, path)
      mkdirSync(join(target, '..'), { recursive: true })
      writeFileSync(target, file.bytes)
    }
    return asset
  })
  .sort((left, right) => left.path.localeCompare(right.path))

const catalog = JSON.parse(
  releaseObjects.find((file) => file.path === 'catalog/manifest.json').bytes.toString('utf8'),
)
const catalogStartup = [
  'catalog/manifest.json',
  ...[catalog.archive, catalog.index, catalog.cardNames]
    .filter(Boolean)
    .map((entry) => `catalog/${entry.file}`),
]
const startupAssets = [
  'web/engine-wasm-worker.js',
  'catalog/card-images.json.br',
  WASM_LOADER,
  WASM_MODULE,
  ...catalogStartup,
]
// The product UI loads the card index lazily on the main thread, so it is not a startup asset.
for (const path of [...startupAssets, 'catalog/card-index.json.br']) {
  if (!assets.some((asset) => asset.path === path)) {
    throw new Error(`Missing release asset: ${path}`)
  }
}

const release = {
  // Schema 2 keeps the top-level `startupAssets`; `runtimes` names the one engine runtime.
  schemaVersion: 2,
  frontendCommit: revision(root),
  leylineCommit: revision(join(root, 'leyline')),
  forgeCommit: revision(join(root, 'leyline/forge')),
  fixedLibraryPickDestinations: true,
  assets,
  startupAssets,
  runtimes: {
    wasm: {
      worker: 'web/engine-wasm-worker.js',
      startupAssets,
      module: WASM_MODULE,
      loader: WASM_LOADER,
    },
  },
}
const releaseId = engineId(release)
const manifest = `${JSON.stringify({ ...release, releaseId }, null, 2)}\n`
writeFileSync(join(output, 'release.json'), manifest)
// The same list under the engine's id, for a page of a later build that needs this engine.
mkdirSync(join(output, 'releases'), { recursive: true })
writeFileSync(join(output, 'releases', `${releaseId}.json`), manifest)
console.log(releaseId)
