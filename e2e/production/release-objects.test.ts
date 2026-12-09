import { describe, expect, test } from 'bun:test'
import { objectProblem, startupObjects, type ReleaseManifest } from './release-objects'

const gz = {
  path: 'wasm/engine-wasm.wasm.gz',
  url: '/browser-engine/objects/aa/engine-wasm.wasm.gz',
  bytes: 10,
  sha256: 'stored',
  contentBytes: 40,
  contentSha256: 'content',
}
const br = { ...gz, path: 'wasm/engine-wasm.wasm.br', url: '/browser-engine/objects/aa/x.br' }
const plain = { path: 'catalog/manifest.json', url: '/o/manifest.json', bytes: 5, sha256: 'plain' }
const ok = { status: 200, contentEncoding: null }

describe('objectProblem', () => {
  test('a .gz object passes as stored or as inflated by HTTP', () => {
    expect(objectProblem(gz, { ...ok, bytes: 10, sha256: 'stored' })).toBeNull()
    expect(
      objectProblem(gz, { ...ok, contentEncoding: 'gzip', bytes: 40, sha256: 'content' }),
    ).toBeNull()
  })

  test('a .br object served as stored bytes names the missing header', () => {
    expect(objectProblem(br, { ...ok, bytes: 10, sha256: 'stored' })).toContain(
      'without Content-Encoding: br',
    )
  })

  test('a body the loader would refuse names what it was checked against', () => {
    expect(objectProblem(gz, { ...ok, bytes: 10, sha256: 'other' })).toContain(
      'neither this body nor its stored form (10 bytes, sha256 stored) nor its content (40 bytes, sha256 content)',
    )
    expect(
      objectProblem(plain, { ...ok, contentEncoding: 'zstd', bytes: 40, sha256: 'content' }),
    ).toContain('got 40 bytes, sha256 content, content-encoding zstd')
  })

  test('a non-200 answer names the status and URL', () => {
    expect(objectProblem(plain, { ...ok, status: 404, bytes: 0, sha256: '' })).toBe(
      'catalog/manifest.json: HTTP 404 from /o/manifest.json',
    )
  })
})

test('startupObjects resolves the Wasm startup set and rejects an incomplete manifest', () => {
  const release: ReleaseManifest = {
    schemaVersion: 2,
    releaseId: 'r',
    assets: [gz, plain],
    startupAssets: [gz.path, plain.path],
    runtimes: { wasm: { worker: 'web/w.js', startupAssets: [gz.path, plain.path] } },
  }
  expect(startupObjects(release).map((asset) => asset.path)).toEqual([gz.path, plain.path])
  expect(() => startupObjects({ ...release, runtimes: {} })).toThrow('no runtimes.wasm')
  expect(() =>
    startupObjects({ ...release, runtimes: { wasm: { worker: 'w', startupAssets: ['missing'] } } }),
  ).toThrow('missing without an asset entry')
})
