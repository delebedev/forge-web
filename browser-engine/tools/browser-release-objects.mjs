// The release objects that ship brotli-encoded. The production origin does not compress, so these are stored
// as brotli (`.br`) and served with `Content-Encoding: br` (docs/examples/nginx.conf); the browser decodes them before
// the page or worker sees the bytes. The build writes them gzip-compressed (`.gz`), and the release re-encodes
// the content of every such file. The catalog archive is written with stored entries, so one brotli stream over
// it finds the redundancy across card scripts that per-entry deflate cannot.
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { brotliCompress, constants, gunzipSync } from 'node:zlib'

const compress = promisify(brotliCompress)

// Files the build writes uncompressed that ship brotli-encoded too.
const ENCODED_AS_STORED = new Set(['catalog/catalog.zip'])

export function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex')
}

/**
 * The content brotli-encoded at quality 11 with a 16 MB window. With `cache`, a directory, an encoding is
 * kept under its content's hash and these settings, so a rebuild with an unchanged module or catalog skips the
 * slow encode.
 */
export async function brotli(content, cache) {
  const kept = cache && join(cache, `${sha256(content)}-q11-w24.br`)
  if (kept && existsSync(kept)) {
    return readFileSync(kept)
  }
  const encoded = await compress(content, {
    params: {
      [constants.BROTLI_PARAM_QUALITY]: 11,
      [constants.BROTLI_PARAM_LGWIN]: 24,
      [constants.BROTLI_PARAM_SIZE_HINT]: content.byteLength,
    },
  })
  if (kept) {
    mkdirSync(cache, { recursive: true })
    writeFileSync(kept, encoded)
  }
  return encoded
}

/**
 * The release's files: `files` ({ path, bytes }) with each `.gz` file, and the catalog archive, replaced by
 * a `.br` file of the same content, and the catalog manifest's entries renamed to match. A manifest entry
 * keeps `sha256` (the content's) and gets the size (`bytes`) and
 * `compressedSha256` of the file it now names.
 */
export async function releaseFiles(files, cache) {
  const byPath = new Map(files.map((file) => [file.path, file]))
  const renamed = new Map()
  await Promise.all(
    files
      .filter(({ path }) => path.endsWith('.gz') || ENCODED_AS_STORED.has(path))
      .map(async ({ path, bytes }) => {
        const gzip = path.endsWith('.gz')
        const content = gzip ? gunzipSync(bytes) : bytes
        const target = `${gzip ? path.slice(0, -'.gz'.length) : path}.br`
        byPath.delete(path)
        byPath.set(target, { path: target, bytes: await brotli(content, cache), content })
        renamed.set(path, target)
      }),
  )
  const manifest = byPath.get('catalog/manifest.json')
  if (manifest) {
    const catalog = JSON.parse(manifest.bytes.toString('utf8'))
    for (const key of ['archive', 'index', 'cardNames']) {
      const target = catalog[key] && renamed.get(`catalog/${catalog[key].file}`)
      if (target) {
        const { bytes } = byPath.get(target)
        catalog[key] = {
          ...catalog[key],
          file: target.slice('catalog/'.length),
          bytes: bytes.byteLength,
          compressedSha256: sha256(bytes),
        }
      }
    }
    byPath.set(manifest.path, {
      path: manifest.path,
      bytes: Buffer.from(`${JSON.stringify(catalog, null, 2)}\n`),
    })
  }
  return [...byPath.values()]
}

/**
 * The engine's id: the hash of all the manifest says about what runs, without the commits it was built from.
 * A saved game resumes and a shared draft goes on only in the engine with the id it began in, so a release
 * that changes no engine file must keep the id.
 */
export function engineId({
  frontendCommit: _frontend,
  leylineCommit: _leyline,
  forgeCommit: _forge,
  ...engine
}) {
  return sha256(JSON.stringify(engine))
}

/** The manifest entry for one release file; a `.br` file also describes its decoded content. */
export function releaseAsset({ path, bytes, content }) {
  const hash = sha256(bytes)
  const asset = {
    path,
    url: `/browser-engine/objects/${hash}/${path.split('/').at(-1)}`,
    bytes: bytes.byteLength,
    sha256: hash,
  }
  return content
    ? { ...asset, contentBytes: content.byteLength, contentSha256: sha256(content) }
    : asset
}
