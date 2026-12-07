import { afterEach, expect, it } from 'bun:test'
import { createHash } from 'node:crypto'
import {
  getBrowserRelease,
  resetBrowserReleaseForTest,
  warmBrowserRelease,
} from './browser-release'
import { EngineRuntimePolicy } from './browser-runtime'

const originalFetch = globalThis.fetch
afterEach(() => {
  globalThis.fetch = originalFetch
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
          startupAssets: ['lib/runtime.jar'],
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
        startupAssets: ['web/engine-worker.js', 'lib/runtime.jar'],
        runtimes: {
          cheerpj: {
            worker: 'web/engine-worker.js',
            startupAssets: ['web/engine-worker.js', 'lib/runtime.jar'],
          },
          wasm: {
            worker: 'web/engine-wasm-worker.js',
            startupAssets: ['web/engine-wasm-worker.js', 'wasm/engine.wasm'],
          },
          future: { worker: 'web/other.js', startupAssets: [] },
        },
        assets: [
          'web/engine-worker.js',
          'lib/runtime.jar',
          'web/engine-wasm-worker.js',
          'wasm/engine.wasm',
        ].map(asset),
      })
    }
    return new Response(files.get(url.split('/').at(-1)!)!.content)
  }) as typeof fetch
  const runtimes = new EngineRuntimePolicy({
    wasmShare: 100,
    desktop: () => true,
    override: () => null,
    wasmSupported: () => true,
  })

  const warmup = await warmBrowserRelease(new AbortController().signal, runtimes)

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

it('ignores malformed and unknown runtime entries and warms the CheerpJ set', async () => {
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
            cheerpj: 'web/engine-worker.js',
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
  const runtimes = new EngineRuntimePolicy({
    wasmShare: 100,
    desktop: () => true,
    override: () => null,
    wasmSupported: () => true,
  })

  expect((await getBrowserRelease()).runtimes).toEqual({})
  await warmBrowserRelease(new AbortController().signal, runtimes)

  expect(requests.slice(1)).toEqual([`/browser-engine/objects/${sha256}/runtime.jar`])
  resetBrowserReleaseForTest()
})

it('accepts a gzip startup asset that the server delivered inflated', async () => {
  const content = new TextEncoder().encode('{"card":"image"}')
  const stored = new Uint8Array(Bun.gzipSync(content))
  const hash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
  globalThis.fetch = (async (input: string | URL | Request) =>
    String(input).endsWith('release.json')
      ? Response.json({
          schemaVersion: 2,
          releaseId: 'release',
          startupAssets: ['catalog/card-images.json.gz'],
          assets: [
            {
              path: 'catalog/card-images.json.gz',
              url: `/browser-engine/objects/${hash(stored)}/card-images.json.gz`,
              bytes: stored.byteLength,
              sha256: hash(stored),
              contentBytes: content.byteLength,
              contentSha256: hash(content),
            },
          ],
        })
      : // As with `Content-Encoding: gzip`: the browser hands over the inflated bytes.
        new Response(content)) as typeof fetch

  expect(await warmBrowserRelease(new AbortController().signal)).toMatchObject({
    status: 'complete',
    bytes: content.byteLength,
  })
})
