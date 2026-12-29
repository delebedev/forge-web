import { expect, test } from 'bun:test'
import { mkdtempSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { brotliDecompressSync, gzipSync } from 'node:zlib'
import { engineId, releaseAsset, releaseFiles, sha256 } from './browser-release-objects.mjs'

const text = (value: string) => Buffer.from(value)

test('every gzip file and the catalog archive ship as brotli files of the same content, named in the catalog manifest', async () => {
  const archive = text('stored zip '.repeat(100))
  const index = text('{"cards":[]}'.repeat(100))
  const names = text('Island\n'.repeat(100))
  const manifest = {
    archive: { file: 'catalog.zip', sha256: sha256(archive), bytes: 1, entryCount: 1 },
    index: { file: 'catalog-index.json.gz', sha256: sha256(index), bytes: 1 },
    cardNames: { file: 'cardsfolder.index.gz', sha256: sha256(names), bytes: 1, aliases: 2 },
  }
  const cache = mkdtempSync(join(tmpdir(), 'release-brotli-'))
  const files = await releaseFiles(
    [
      { path: 'catalog/manifest.json', bytes: text(JSON.stringify(manifest)) },
      { path: 'catalog/catalog.zip', bytes: archive },
      { path: 'catalog/catalog-index.json.gz', bytes: gzipSync(index) },
      { path: 'catalog/cardsfolder.index.gz', bytes: gzipSync(names) },
      { path: 'wasm/engine-wasm.wasm.gz', bytes: gzipSync(text('module')) },
    ],
    cache,
  )
  const byPath = Object.fromEntries(files.map((file) => [file.path, file]))

  expect(Object.keys(byPath).sort()).toEqual([
    'catalog/cardsfolder.index.br',
    'catalog/catalog-index.json.br',
    'catalog/catalog.zip.br',
    'catalog/manifest.json',
    'wasm/engine-wasm.wasm.br',
  ])
  const encodedIndex = byPath['catalog/catalog-index.json.br']!.bytes
  expect(brotliDecompressSync(encodedIndex)).toEqual(index)
  expect(JSON.parse(byPath['catalog/manifest.json']!.bytes.toString())).toEqual({
    archive: {
      ...manifest.archive,
      file: 'catalog.zip.br',
      bytes: byPath['catalog/catalog.zip.br']!.bytes.byteLength,
      compressedSha256: sha256(byPath['catalog/catalog.zip.br']!.bytes),
    },
    index: {
      file: 'catalog-index.json.br',
      sha256: sha256(index),
      bytes: encodedIndex.byteLength,
      compressedSha256: sha256(encodedIndex),
    },
    cardNames: {
      ...manifest.cardNames,
      file: 'cardsfolder.index.br',
      bytes: byPath['catalog/cardsfolder.index.br']!.bytes.byteLength,
      compressedSha256: sha256(byPath['catalog/cardsfolder.index.br']!.bytes),
    },
  })
  // Kept by content, so the next release reuses them.
  expect(readdirSync(cache).sort()).toEqual(
    [archive, index, names, text('module')]
      .map((content) => `${sha256(content)}-q11-w24.br`)
      .sort(),
  )

  // The release entry describes the stored file and the content the browser decodes.
  const module = byPath['wasm/engine-wasm.wasm.br']!
  expect(releaseAsset(module)).toEqual({
    path: 'wasm/engine-wasm.wasm.br',
    url: `/browser-engine/objects/${sha256(module.bytes)}/engine-wasm.wasm.br`,
    bytes: module.bytes.byteLength,
    sha256: sha256(module.bytes),
    contentBytes: 6,
    contentSha256: sha256(text('module')),
  })
  expect(brotliDecompressSync(byPath['catalog/catalog.zip.br']!.bytes)).toEqual(archive)
  expect(releaseAsset(byPath['catalog/manifest.json']!)).not.toHaveProperty('contentBytes')
})

test('the engine id follows the engine files, not the commits they were built from', () => {
  const manifest = (module: string, commit: string) => ({
    schemaVersion: 2,
    frontendCommit: commit,
    leylineCommit: commit,
    forgeCommit: commit,
    assets: [releaseAsset({ path: 'wasm/engine-wasm.wasm.br', bytes: text(module) })],
    startupAssets: ['wasm/engine-wasm.wasm.br'],
  })
  const id = engineId(manifest('module', 'one'))

  expect(id).toMatch(/^[0-9a-f]{64}$/)
  expect(engineId(manifest('module', 'two'))).toBe(id)
  expect(engineId(manifest('changed', 'one'))).not.toBe(id)
  expect(engineId({ ...manifest('module', 'one'), startupAssets: [] })).not.toBe(id)
})
