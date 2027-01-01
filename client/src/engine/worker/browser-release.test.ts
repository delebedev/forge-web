import { afterEach, expect, it } from 'bun:test'
import { createHash } from 'node:crypto'
import { brotliCompressSync } from 'node:zlib'
import { getBrowserRelease, releaseAssetBytes, resetBrowserReleaseForTest } from './browser-release'
import { selectEngineRuntime } from './browser-runtime'

const originalFetch = globalThis.fetch
afterEach(() => {
  globalThis.fetch = originalFetch
})

it('does not select a destination with an unsupported manifest version', async () => {
  resetBrowserReleaseForTest()
  globalThis.fetch = Object.assign(
    async () =>
      Response.json({
        schemaVersion: 3,
        releaseId: 'b'.repeat(64),
        startupAssets: [],
        assets: [],
      }),
    { preconnect: originalFetch.preconnect },
  )
  expect(await getBrowserRelease().catch((error: unknown) => error)).toMatchObject({
    message: 'Release manifest is incompatible. Refresh and retry.',
  })
})

it('retries a failed manifest and shares the next request', async () => {
  resetBrowserReleaseForTest()
  const requests: string[] = []
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = String(input)
    requests.push(url)
    if (requests.length === 1) {
      return new Response('{}', { status: 503 })
    }
    return Response.json({ schemaVersion: 2, releaseId: 'release', startupAssets: [], assets: [] })
  }) as typeof fetch

  expect(await getBrowserRelease().catch((error: unknown) => error)).toMatchObject({
    message: 'Release manifest download failed (503)',
  })
  const next = getBrowserRelease()
  expect(getBrowserRelease()).toBe(next)
  expect((await next).releaseId).toBe('release')
  expect(requests).toEqual(['/browser-engine/release.json', '/browser-engine/release.json'])
})

it('ignores malformed and unknown runtime entries', async () => {
  resetBrowserReleaseForTest()
  const content = new TextEncoder().encode('runtime')
  const sha256 = createHash('sha256').update(content).digest('hex')
  const requests: string[] = []
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = String(input)
    requests.push(url)
    return url.endsWith('release.json')
      ? Response.json({
          schemaVersion: 2,
          releaseId: 'release',
          startupAssets: ['lib/runtime.jar'],
          runtimes: {
            cheerpj: { worker: 'web/engine-worker.js', startupAssets: ['lib/runtime.jar'] },
            wasm: { worker: 'web/engine-wasm-worker.js' },
            future: { worker: 'web/other.js', startupAssets: [] },
          },
          assets: [
            {
              path: 'lib/runtime.jar',
              url: `/browser-engine/objects/${sha256}/runtime.jar`,
              bytes: content.byteLength,
              sha256,
            },
          ],
        })
      : new Response(content)
  }) as typeof fetch
  expect((await getBrowserRelease()).runtimes).toEqual({})
  expect(requests.slice(1)).toEqual([])
  resetBrowserReleaseForTest()
})

it('checks a brotli asset as the content the browser decoded', async () => {
  const content = new TextEncoder().encode('{"card":"image"}')
  const stored = new Uint8Array(brotliCompressSync(content))
  const hash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
  const release = (served: Uint8Array<ArrayBuffer>) => {
    resetBrowserReleaseForTest()
    globalThis.fetch = (async (input: string | URL | Request) =>
      String(input).endsWith('release.json')
        ? Response.json({
            schemaVersion: 2,
            releaseId: 'release',
            startupAssets: ['catalog/card-images.json.br'],
            runtimes: {
              wasm: {
                worker: 'web/engine-wasm-worker.js',
                startupAssets: ['catalog/card-images.json.br'],
              },
            },
            assets: [
              {
                path: 'catalog/card-images.json.br',
                url: `/browser-engine/objects/${hash(stored)}/card-images.json.br`,
                bytes: stored.byteLength,
                sha256: hash(stored),
                contentBytes: content.byteLength,
                contentSha256: hash(content),
              },
            ],
          })
        : new Response(served)) as typeof fetch
  }

  // As with `Content-Encoding: br`: the browser hands over the decoded bytes.
  release(content)
  expect(await releaseAssetBytes('catalog/card-images.json.br')).toEqual(content)

  // Without it the stored encoding arrives, which names the missing header.
  release(stored)
  expect(
    await releaseAssetBytes('catalog/card-images.json.br').catch((error: unknown) => error),
  ).toMatchObject({
    message: 'Release asset arrived without Content-Encoding: br: catalog/card-images.json.br',
  })
  resetBrowserReleaseForTest()
})

it('starts the engine from release.json as browser-engine/tools/build-browser-release.mjs writes it', async () => {
  // Every field the build writes, so a tab on an older or newer client reads the same file.
  const startupAssets = ['web/engine-wasm-worker.js', 'wasm/engine-wasm.wasm.br']
  const written = {
    schemaVersion: 2,
    frontendCommit: 'f'.repeat(40),
    leylineCommit: 'l'.repeat(40),
    forgeCommit: 'g'.repeat(40),
    assets: startupAssets.map((path) => ({
      path,
      url: `/browser-engine/objects/${'0'.repeat(64)}/${path.split('/').pop()}`,
      bytes: 1,
      sha256: '0'.repeat(64),
    })),
    startupAssets,
    runtimes: {
      wasm: {
        worker: 'web/engine-wasm-worker.js',
        startupAssets,
        module: 'wasm/engine-wasm.wasm.br',
        loader: 'wasm/engine-wasm-runtime.js',
      },
    },
    releaseId: 'release',
  }
  resetBrowserReleaseForTest()
  globalThis.fetch = (async () => Response.json(written)) as unknown as typeof fetch
  const release = await getBrowserRelease()
  expect(release.releaseId).toBe('release')
  expect(selectEngineRuntime(release)).toMatchObject({
    entry: { worker: 'web/engine-wasm-worker.js', startupAssets },
  })
  resetBrowserReleaseForTest()
})
