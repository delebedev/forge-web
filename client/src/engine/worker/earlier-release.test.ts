import { afterEach, expect, it, spyOn } from 'bun:test'
import { getEarlierRelease } from './browser-release'

const id = 'a'.repeat(64)
const asset = (path: string) => ({
  path,
  url: `/browser-engine/objects/${path}`,
  bytes: 1,
  sha256: 'x',
})
const manifest = {
  schemaVersion: 2,
  releaseId: id,
  assets: ['worker.js', 'engine.wasm', 'extra.json'].map(asset),
  startupAssets: ['engine.wasm'],
  runtimes: { wasm: { worker: 'worker.js', startupAssets: ['engine.wasm'] } },
}
const list = `/browser-engine/releases/${id}.json`

let fetched: ReturnType<typeof spyOn> | undefined
afterEach(() => fetched?.mockRestore())

function site(answers: Record<string, () => Response>) {
  fetched = spyOn(globalThis, 'fetch').mockImplementation((async (url: string) =>
    (answers[url] ?? (() => new Response('', { status: 404 })))()) as unknown as typeof fetch)
}
const files = {
  [list]: () => Response.json(manifest),
  '/browser-engine/objects/worker.js': () => new Response('x'),
  '/browser-engine/objects/engine.wasm': () => new Response('x'),
}

it('finds an earlier engine whose list and startup files are there', async () => {
  site(files)
  expect((await getEarlierRelease(id))?.releaseId).toBe(id)
})

it.each([
  ['its list is gone', { ...files, [list]: () => new Response('', { status: 404 }) }],
  ['the site answers with its start page', { ...files, [list]: () => new Response('<html>') }],
  [
    'its list is of another engine',
    { ...files, [list]: () => Response.json({ ...manifest, releaseId: 'b'.repeat(64) }) },
  ],
  [
    'a startup file is gone',
    { ...files, '/browser-engine/objects/engine.wasm': () => new Response('', { status: 404 }) },
  ],
] as [string, Record<string, () => Response>][])('finds none when %s', async (_what, answers) => {
  site(answers)
  expect(await getEarlierRelease(id)).toBeNull()
})

it.each([
  ['the site fails', '502', () => new Response('', { status: 502 })],
  [
    'the connection drops inside the list',
    'dropped',
    () =>
      new Response(
        new ReadableStream({
          start(body) {
            body.enqueue(new TextEncoder().encode('{"schema'))
            body.error(new TypeError('dropped'))
          },
        }),
      ),
  ],
] as const)('does not call an engine gone when %s', async (_what, reason, answer) => {
  site({ ...files, [list]: answer })
  const error: unknown = await getEarlierRelease(id).catch((failure: unknown) => failure)
  expect(String(error)).toContain(reason)
})
