import { afterEach, expect, it } from 'bun:test'
import { createHash } from 'node:crypto'
import { brotliCompressSync } from 'node:zlib'
import {
  getBrowserRelease,
  releaseAssetBytes,
  resetBrowserReleaseForTest,
  warmBrowserRelease,
} from './browser-release'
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

it('retries a failed manifest before sharing a verified startup warmup', async () => {
  const content = new TextEncoder().encode('runtime')
  const sha256 = createHash('sha256').update(content).digest('hex')
  const requests: string[] = []
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = String(input)
    requests.push(url)
    if (requests.length === 1) {
      return new Response('{}', { status: 503 })
    }
    return url.endsWith('release.json')
      ? Response.json({
          schemaVersion: 2,
          releaseId: 'release',
          startupAssets: ['web/engine-wasm-worker.js'],
          runtimes: {
            wasm: {
              worker: 'web/engine-wasm-worker.js',
              startupAssets: ['web/engine-wasm-worker.js'],
            },
          },
          assets: [
            {
              path: 'web/engine-wasm-worker.js',
              url: `/browser-engine/objects/${sha256}/engine-wasm-worker.js`,
              bytes: content.byteLength,
              sha256,
            },
          ],
        })
      : new Response(content)
  }) as typeof fetch

  const signal = new AbortController().signal
  expect(await warmBrowserRelease(signal).catch((error: unknown) => error)).toMatchObject({
    message: 'Release manifest download failed (503)',
  })
  const [first, second] = await Promise.all([
    warmBrowserRelease(signal),
    warmBrowserRelease(signal),
  ])

  expect(first).toEqual(second)
  expect(first).toMatchObject({ status: 'complete', bytes: content.byteLength })
  expect(requests).toHaveLength(3)
  expect(requests.slice(0, 2)).toEqual([
    '/browser-engine/release.json',
    '/browser-engine/release.json',
  ])
})

it('warms only the startup set of the runtime the next engine selects, counting every file', async () => {
  resetBrowserReleaseForTest()
  const files = new Map(
    ['engine-worker.js', 'runtime.jar', 'engine-wasm-worker.js', 'engine.wasm'].map((name) => {
      const content = new TextEncoder().encode(name)
      return [name, { content, sha256: createHash('sha256').update(content).digest('hex') }]
    }),
  )
  const asset = (path: string) => {
    const file = files.get(path.split('/').at(-1)!)!
    const url = `/browser-engine/objects/${file.sha256}/${path.split('/').at(-1)}`
    return { path, url, bytes: file.content.byteLength, sha256: file.sha256 }
  }
  const requests: string[] = []
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = String(input)
    requests.push(url)
    if (url.endsWith('release.json')) {
      return Response.json({
        schemaVersion: 2,
        releaseId: 'release',
        startupAssets: ['web/engine-wasm-worker.js', 'wasm/engine.wasm'],
        runtimes: {
          wasm: {
            worker: 'web/engine-wasm-worker.js',
            startupAssets: ['web/engine-wasm-worker.js', 'wasm/engine.wasm'],
          },
          future: { worker: 'web/other.js', startupAssets: [] },
        },
        assets: ['web/engine-wasm-worker.js', 'wasm/engine.wasm'].map(asset),
      })
    }
    return new Response(files.get(url.split('/').at(-1)!)!.content)
  }) as typeof fetch
  const warmup = await warmBrowserRelease(new AbortController().signal)

  // Both files download at once; the reported total must count each of them.
  expect(warmup).toMatchObject({
    status: 'complete',
    bytes:
      files.get('engine-wasm-worker.js')!.content.byteLength +
      files.get('engine.wasm')!.content.byteLength,
  })
  expect(
    requests
      .slice(1)
      .map((url) => url.split('/').at(-1))
      .sort(),
  ).toEqual(['engine-wasm-worker.js', 'engine.wasm'])
  resetBrowserReleaseForTest()
})

it('ignores malformed and unknown runtime entries and downloads nothing without a Wasm entry', async () => {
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
  expect(
    await warmBrowserRelease(new AbortController().signal).catch((error: unknown) => error),
  ).toMatchObject({ message: 'Release has no Wasm runtime' })

  expect(requests.slice(1)).toEqual([])
  resetBrowserReleaseForTest()
})

it('checks a brotli startup asset as the content the browser decoded', async () => {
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
  expect(await warmBrowserRelease(new AbortController().signal)).toMatchObject({
    status: 'complete',
    bytes: content.byteLength,
  })
  expect(await releaseAssetBytes('catalog/card-images.json.br')).toEqual(content)

  // Without it the stored encoding arrives, which names the missing header.
  release(stored)
  expect(
    await warmBrowserRelease(new AbortController().signal).catch((error: unknown) => error),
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
