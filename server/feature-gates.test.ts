import { afterEach, expect, spyOn, test } from 'bun:test'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { GateStore } from './feature-gates.ts'
import { Logger } from './platform/log.ts'
import { OPERATOR_TOKEN, testServer } from './test/test-support.ts'

const newFile = () => join(mkdtempSync(join(tmpdir(), 'forge-web-gates-')), 'feature-gates.json')
const cleanup: (() => unknown)[] = []
afterEach(() => cleanup.splice(0).forEach((undo) => undo()))

/** A server on `path`; two on one path are a release under way. */
function start(path = newFile()) {
  const gates = new GateStore(path)
  const app = testServer({ gates })
  cleanup.push(() => gates.close(), app.stop)
  const operator = (method: string, name = '', body?: unknown, token = OPERATOR_TOKEN) =>
    app.request(`/api/operator/gates${name && `/${name}`}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    })
  return {
    path,
    operator,
    request: app.request,
    set: async (name: string, share: number) =>
      (await operator('PUT', name, { share })).json() as Promise<unknown>,
    shares: async () => (await app.request('/api/gates')).json() as Promise<unknown>,
  }
}

test('a change touches one gate, answers with all of them and shows in the next public read', async () => {
  const site = start()
  expect(await site.shares()).toEqual({})
  await site.set('new_landing', 5)
  expect(await site.set('match_copies', 10)).toEqual({ new_landing: 5, match_copies: 10 })
  expect(await site.set('match_copies', 0)).toEqual({ new_landing: 5, match_copies: 0 })
  expect(await site.shares()).toEqual({ new_landing: 5, match_copies: 0 })

  const removed = await site.operator('DELETE', 'new_landing')
  expect(await removed.json()).toEqual({ match_copies: 0 })
  expect(await (await site.operator('GET')).json()).toEqual({ match_copies: 0 })
  expect(await site.shares()).toEqual({ match_copies: 0 })
})

test('only an operator changes or lists gates', async () => {
  const site = start()
  await site.set('example', 10)
  for (const [method, name, body] of [
    ['GET', '', undefined],
    ['PUT', 'example', { share: 100 }],
    ['DELETE', 'example', undefined],
  ] as const) {
    expect((await site.operator(method, name, body, 'wrong')).status).toBe(404)
  }
  expect(await site.shares()).toEqual({ example: 10 })
})

test('a bad share or name is refused and changes nothing', async () => {
  const site = start()
  await site.set('example', 10)
  for (const share of [-1, 101, 5.5, '10', 'off', true, null, undefined]) {
    expect((await site.operator('PUT', 'example', { share })).status).toBe(400)
  }
  for (const name of ['Example', 'match-copies', '2_copies', '__proto__', 'a'.repeat(41)]) {
    expect((await site.operator('PUT', name, { share: 1 })).status).toBe(400)
  }
  expect(await site.shares()).toEqual({ example: 10 })
})

test('the shares outlive a restart', async () => {
  const site = start()
  await site.set('example', 10)
  expect(await start(site.path).shares()).toEqual({ example: 10 })
})

test('while two servers overlap, a change in one reaches the other and neither drops it', async () => {
  const old = start()
  await old.set('example', 10)
  const next = start(old.path)
  await old.set('example', 0)
  // The new server has not read the file again yet, and still starts from the stop.
  expect(await next.set('other', 5)).toEqual({ example: 0, other: 5 })
  await old.set('other', 0)
  await Bun.sleep(1200)
  expect(await next.shares()).toEqual({ example: 0, other: 0 })
})

test('a file that cannot be read leaves the last shares in force, and a change repairs it', async () => {
  const site = start()
  await site.set('example', 10)
  writeFileSync(site.path, '{"example":')
  expect(await start(site.path).shares()).toEqual({})
  expect(await site.set('other', 5)).toEqual({ example: 10, other: 5 })
  expect(JSON.parse(readFileSync(site.path, 'utf8'))).toEqual({ example: 10, other: 5 })
})

test('a server that never read the file refuses a change, which would drop the stops in it', async () => {
  const old = start()
  await old.set('example', 0)
  writeFileSync(old.path, '')
  const next = start(old.path)
  expect((await next.operator('PUT', 'other', { share: 5 })).status).toBe(500)
  // The old server still knows them, and repairs the file for both.
  await old.set('other', 5)
  expect(await next.set('other', 6)).toEqual({ example: 0, other: 6 })
})

test('the public read needs no login and is not sent twice', async () => {
  const site = start()
  await site.set('example', 10)
  const first = await site.request('/api/gates')
  expect(first.headers.get('Cache-Control')).toBe('no-cache')
  expect(first.headers.get('Set-Cookie')).toBeNull()
  const etag = first.headers.get('ETag')!
  const again = (tag: string) =>
    site.request('/api/gates', { headers: { 'If-None-Match': tag, 'Cache-Control': 'no-cache' } })
  expect((await again(etag)).status).toBe(304)
  expect((await again(`W/${etag}`)).status).toBe(304)
  await site.set('example', 11)
  expect((await again(etag)).status).toBe(200)
})

test('each change is one line in the log', async () => {
  const info = spyOn(Logger.prototype, 'info')
  cleanup.push(() => info.mockRestore())
  const site = start()
  await site.set('example', 10)
  await site.set('example', 0)
  await site.operator('DELETE', 'example')
  expect(info.mock.calls.filter(([message]) => message === 'Feature gate changed')).toEqual([
    ['Feature gate changed', { gate: 'example', old: 'none', new: 10 }],
    ['Feature gate changed', { gate: 'example', old: 10, new: 0 }],
    ['Feature gate changed', { gate: 'example', old: 0, new: 'none' }],
  ])
})
