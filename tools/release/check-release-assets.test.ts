import { afterEach, describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { releaseAssetProblems } from './check-release-assets.mjs'

const roots: string[] = []
afterEach(() => roots.splice(0).forEach((root) => rmSync(root, { recursive: true, force: true })))

const bytes = Buffer.from('brotli bytes')
const hash = createHash('sha256').update(bytes).digest('hex')

function release(files: Record<string, Buffer>, path = 'catalog/card-images.json.br') {
  const root = mkdtempSync(join(tmpdir(), 'release-assets-'))
  roots.push(root)
  mkdirSync(join(root, 'browser-engine'))
  for (const [file, data] of Object.entries(files)) {
    mkdirSync(join(root, 'browser-engine', file, '..'), { recursive: true })
    writeFileSync(join(root, 'browser-engine', file), data)
  }
  const asset = {
    path,
    url: `/browser-engine/objects/${hash}/x`,
    bytes: bytes.byteLength,
    sha256: hash,
  }
  const manifest = JSON.stringify({ schemaVersion: 2, assets: [asset], releaseId: 'engine' })
  writeFileSync(join(root, 'browser-engine/release.json'), manifest)
  mkdirSync(join(root, 'browser-engine/releases'))
  writeFileSync(join(root, 'browser-engine/releases/engine.json'), manifest)
  return root
}

describe('releaseAssetProblems', () => {
  test('an asset at its plain path with the manifest size and hash passes', () => {
    expect(releaseAssetProblems(release({ 'catalog/card-images.json.br': bytes }))).toEqual([])
  })

  test('a release that later pages cannot find by its engine is refused', () => {
    const root = release({ 'catalog/card-images.json.br': bytes })
    rmSync(join(root, 'browser-engine/releases/engine.json'))
    expect(releaseAssetProblems(root)).toEqual([
      'releases/engine.json: missing or not the same as release.json',
    ])
  })

  test('an asset only under objects/ is missing', () => {
    expect(releaseAssetProblems(release({ [`objects/${hash}/x`]: bytes }))).toEqual([
      'catalog/card-images.json.br: missing at browser-engine/catalog/card-images.json.br',
    ])
  })

  test('different bytes at the plain path are a mismatch', () => {
    expect(
      releaseAssetProblems(release({ 'catalog/card-images.json.br': Buffer.from('other') }))[0],
    ).toContain('the manifest has 12 bytes')
  })

  test('a path that leaves browser-engine/ is refused', () => {
    expect(releaseAssetProblems(release({}, '../index.html'))).toEqual([
      '../index.html: invalid asset path',
    ])
  })
})
