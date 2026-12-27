import { expect, spyOn, test } from 'bun:test'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ReplayRestart } from '../contract/replay-delivery.ts'
import { Logger } from '../platform/log.ts'
import { OPERATOR_TOKEN, testServer } from '../test/test-support.ts'
import { ReplayArchive, s3Bucket, unpackReplay, type ArchiveBucket } from './archive.ts'
import { MatchReplayStore, type ReplayStoreConfig } from './store.ts'

const MINUTE = 60_000
const DEVICE = '0bed291b-fb16-49a0-94ad-2c4a97300f90'
const OTHER_DEVICE = '1bed291b-fb16-49a0-94ad-2c4a97300f90'
const ACCOUNT = '2bed291b-fb16-49a0-94ad-2c4a97300f90'
const START = Date.parse('2026-12-27T23:50:00Z')
const id = (game: number) => `browser-11111111-1111-4111-8111-11111111111${game}`

class MemoryBucket implements ArchiveBucket {
  readonly files = new Map<string, Uint8Array>()
  down = false
  refused = ''
  async put(key: string, bytes: Uint8Array) {
    if (this.down || key === this.refused) {
      throw new Error('bucket unreachable')
    }
    this.files.set(key, bytes)
  }
  async *keys() {
    yield* [...this.files.keys()]
  }
  async delete(key: string) {
    this.files.delete(key)
  }
}

function fixture(config: Partial<ReplayStoreConfig> = {}) {
  const root = mkdtempSync(join(tmpdir(), 'replay-archive-'))
  const clock = { now: START }
  const bucket = new MemoryBucket()
  const open = () => {
    const store = new MatchReplayStore({ root, ...config }, () => clock.now)
    return { store, archive: new ReplayArchive(store, bucket, () => clock.now) }
  }
  return { root, clock, bucket, open, ...open() }
}

function send(
  store: MatchReplayStore,
  game: number,
  seq: number,
  {
    complete = false,
    deviceId = DEVICE,
    accountId = null as string | null,
    padding = 0,
    restart = undefined as ReplayRestart | undefined,
  } = {},
) {
  const chunk = {
    version: 2,
    label: 'Browser match',
    source: 'forge-web-browser',
    viewerSeatId: 1,
    matchId: id(game),
    release: 'test',
    batches: [{ messages: [{ seq }] }],
    cards: {
      [seq]: padding ? crypto.getRandomValues(Buffer.alloc(padding)).toString('hex') : 'Köln',
    },
    responses: [],
    events: [{ seq, timeMs: seq, direction: 'outbound', seatId: 1, batchIndex: seq - 1 }],
    status: { complete, reason: complete ? 'completed' : 'streaming', truncated: false },
    context: { execution: 'browser', attemptId: DEVICE, matchId: id(game), gameType: 'commander' },
  }
  const body = new TextEncoder().encode(JSON.stringify(chunk))
  return store.ingestBrowserChunk({ deviceId, accountId }, id(game), seq - 1, body, restart)
}

const key = (game: number, device = DEVICE, account = '') =>
  `2026/12/27/${id(game)}.${device}.${account}.jsonl.zst`

test('a finished game is archived at once and equals its export', async () => {
  const { bucket, store, archive } = fixture()
  await send(store, 1, 1)
  await archive.run()
  expect(bucket.files.size).toBe(0)
  await send(store, 1, 2, { complete: true })
  await store.pin(id(1), 'report-1')
  await archive.run()
  expect([...bucket.files.keys()]).toEqual([key(1)])
  const exported = (await store.export(id(1)))!
  expect(exported.events).toHaveLength(2)
  expect(await unpackReplay(bucket.files.get(key(1))!)).toEqual(exported)
  expect(archive.health()).toMatchObject({ pending: 0, archived: 1, failures: 0, lost: 0 })
})

test('a silent game is archived, and going on the next day replaces its copy', async () => {
  const { bucket, clock, store, archive } = fixture()
  await send(store, 1, 1)
  clock.now += 29 * MINUTE
  await archive.run()
  expect(bucket.files.size).toBe(0)
  clock.now += MINUTE
  await archive.run()
  await archive.run()
  expect(archive.health().archived).toBe(1)

  clock.now += 20 * 60 * MINUTE
  await send(store, 1, 2, { complete: true })
  await archive.run()
  expect([...bucket.files.keys()]).toEqual([key(1)])
  expect((await unpackReplay(bucket.files.get(key(1))!)).events).toHaveLength(2)
})

test('an evicted game refills under a stable archive key without replacing its earlier copy', async () => {
  const { bucket, clock, store, archive, open } = fixture({
    maxBytes: 100_000,
    maxMatchBytes: 100_000,
  })
  clock.now -= 60 * MINUTE
  await send(store, 1, 1, { padding: 20_000, accountId: ACCOUNT })
  await send(store, 1, 2, { complete: true, accountId: ACCOUNT })
  await archive.run()
  const originalKey = key(1, DEVICE, ACCOUNT)
  const original = bucket.files.get(originalKey)!

  clock.now += 20 * MINUTE
  await send(store, 2, 1, { padding: 40_000 })
  await send(store, 3, 1, { padding: 40_000 })
  expect(await store.export(id(1))).toBeNull()
  expect(store.health().evictions).toBe(1)

  const restart = { id: crypto.randomUUID(), more: true }
  const opts = { accountId: ACCOUNT, restart }
  await send(store, 1, 1, opts)
  await expect(send(store, 1, 2, { complete: true })).rejects.toThrow('conflicts')
  await expect(
    send(store, 1, 1, { restart: { id: crypto.randomUUID(), more: false } }),
  ).rejects.toThrow('conflicts')
  clock.now += 30 * MINUTE
  await archive.run()
  const copies = () => [...bucket.files.keys()].filter((name) => name.includes(id(1)))
  const [earlier, recovered] = copies()
  expect(earlier).toBe(originalKey)
  expect(recovered).toStartWith(originalKey.replace(/jsonl\.zst$/, ''))
  expect((await unpackReplay(bucket.files.get(recovered!)!)).status.complete).toBe(false)

  store.close()
  const reopened = open()
  await reopened.store.cleanup()
  expect(await send(reopened.store, 1, 1, opts)).toBe(1) // Lost acknowledgement.
  const refill = (await reopened.store.export(id(1)))!
  const finished = {
    ...refill,
    batches: [],
    cards: {},
    events: [],
    status: { ...refill.status, complete: true, reason: 'completed' },
  }
  await reopened.store.ingestBrowserChunk(
    { deviceId: DEVICE, accountId: ACCOUNT },
    id(1),
    1,
    new TextEncoder().encode(JSON.stringify(finished)),
    { ...restart, more: false },
  )
  await reopened.archive.run()
  expect(copies()).toEqual([originalKey, recovered!])
  expect(bucket.files.get(originalKey)).toBe(original)
  expect((await unpackReplay(original)).events).toHaveLength(2)
  const recoveredReplay = await unpackReplay(bucket.files.get(recovered!)!)
  expect(recoveredReplay.events).toHaveLength(1)
  expect(recoveredReplay.status.complete).toBe(true)
  expect(await reopened.archive.deletePlayer({ accountId: ACCOUNT })).toBe(2)
  expect(copies()).toEqual([])
  reopened.store.close()
})

test('a game that goes on during its upload is archived again', async () => {
  const { bucket, clock, store, archive } = fixture()
  await send(store, 1, 1)
  clock.now += 30 * MINUTE
  const put = spyOn(bucket, 'put').mockImplementationOnce(async () => {
    await send(store, 1, 2, { complete: true })
  })
  await archive.run()
  expect(archive.health().pending).toBe(1)
  await archive.run()
  expect(put).toHaveBeenCalledTimes(2)
  expect((await unpackReplay(bucket.files.get(key(1))!)).events).toHaveLength(2)
})

test('failed uploads are retried, also after a restart, and archived games are not sent again', async () => {
  const { bucket, store, archive, open } = fixture()
  await send(store, 1, 1, { complete: true })
  await send(store, 2, 1, { complete: true })
  await store.pin(id(2), 'report-2')
  bucket.down = true
  await archive.run()
  expect(archive.health()).toMatchObject({ pending: 2, archived: 0, failures: 1 })

  bucket.down = false
  const restarted = open()
  await restarted.store.cleanup()
  await restarted.archive.run()
  expect([...bucket.files.keys()].sort()).toEqual([key(1), key(2)])

  const again = open()
  await again.store.cleanup()
  expect(again.archive.health().pending).toBe(0)
})

test('a game that cannot be read or uploaded does not hold up the others', async () => {
  const { root, bucket, store, archive } = fixture()
  for (const game of [1, 2, 3, 4]) {
    await send(store, game, 1, { complete: true })
  }
  const segment = join(root, `${id(1)}.browser-0.chunks.gz`)
  const bytes = readFileSync(segment)
  writeFileSync(segment, '')
  bucket.refused = key(2)
  await archive.run()
  expect(bucket.files.size).toBe(0)
  await archive.run()
  expect([...bucket.files.keys()]).toEqual([key(3), key(4)])

  writeFileSync(segment, bytes)
  bucket.refused = ''
  await archive.run()
  expect([...bucket.files.keys()].sort()).toEqual([key(1), key(2), key(3), key(4)])
  expect(archive.health().pending).toBe(0)
})

test('a chunk with only a new status is archived too', async () => {
  const { bucket, clock, store, archive } = fixture()
  await send(store, 1, 1)
  clock.now += 30 * MINUTE
  await archive.run()
  const chunk = (await store.export(id(1)))!
  const body = { ...chunk, batches: [], cards: {}, responses: [], events: [] }
  body.status = { ...chunk.status, truncated: true }
  await store.ingestBrowserChunk(
    { deviceId: DEVICE, accountId: null },
    id(1),
    1,
    new TextEncoder().encode(JSON.stringify(body)),
  )
  clock.now += 30 * MINUTE
  await archive.run()
  expect((await unpackReplay(bucket.files.get(key(1))!)).status.truncated).toBe(true)
})

test('a game that expired while the server was off counts as lost', async () => {
  const { clock, store, open } = fixture()
  await send(store, 1, 1, { complete: true })
  clock.now += 8 * 24 * 60 * MINUTE
  const restarted = open()
  await restarted.store.cleanup()
  expect(restarted.archive.health()).toMatchObject({ pending: 0, lost: 1 })
})

test('health counts games the disk store dropped before they were archived', async () => {
  const { clock, store, archive } = fixture({ maxBytes: 100_000, maxMatchBytes: 90_000 })
  await send(store, 1, 1, { complete: true, padding: 20_000 })
  await archive.run()
  await send(store, 2, 1, { complete: true, padding: 20_000 })
  clock.now += 20 * MINUTE
  for (const game of [3, 4, 5, 6]) {
    await send(store, game, 1, { padding: 20_000 })
  }
  expect(store.health().evictions).toBe(2)
  expect(archive.health().lost).toBe(1)
})

test('an operator deletes the games of one device or account, on disk and archived', async () => {
  const error = spyOn(Logger.prototype, 'error').mockImplementation(() => {})
  const { root, bucket, store, archive } = fixture()
  const server = testServer({ replays: store, replayArchive: archive })
  try {
    await send(store, 1, 1, { complete: true })
    await send(store, 2, 1, { complete: true, deviceId: OTHER_DEVICE, accountId: ACCOUNT })
    await send(store, 3, 1, { complete: true, deviceId: OTHER_DEVICE })
    await archive.run()
    await send(store, 4, 1, { deviceId: OTHER_DEVICE, accountId: ACCOUNT })

    const path = '/api/operator/player-replays/delete'
    const operator = { Authorization: `Bearer ${OPERATOR_TOKEN}` }
    expect((await server.post(path, { deviceId: DEVICE })).status).toBe(404)
    expect((await server.post(path, {}, operator)).ok).toBe(false)
    expect(bucket.files.size).toBe(3)

    const byAccount = await server.post(path, { accountId: ACCOUNT }, operator)
    expect(await byAccount.json()).toEqual({ stored: 2, failed: 0, archived: 1 })
    expect([...bucket.files.keys()]).toEqual([key(1), key(3, OTHER_DEVICE)])
    // A damaged record is reported and does not stop the rest.
    writeFileSync(join(root, `${id(3)}.browser-meta.json`), '{')
    const byDevice = await server.post(path, { deviceId: DEVICE }, operator)
    expect(await byDevice.json()).toEqual({ stored: 1, failed: 1, archived: 1 })
    expect([...bucket.files.keys()]).toEqual([key(3, OTHER_DEVICE)])
    expect(await store.export(id(1))).toBeNull()
    expect(archive.health()).toMatchObject({ pending: 0, lost: 0 })
  } finally {
    error.mockRestore()
    await server.stop()
  }
})

test('the S3 bucket writes, lists every page and deletes', async () => {
  const objects = new Map<string, Uint8Array>()
  const s3 = Bun.serve({
    port: 0,
    async fetch(request) {
      const url = new URL(request.url)
      const name = decodeURIComponent(url.pathname).replace(/^\/games\/?/, '')
      if (request.method === 'PUT') {
        objects.set(name, await request.bytes())
        return new Response()
      }
      if (request.method === 'DELETE') {
        objects.delete(name)
        return new Response(null, { status: 204 })
      }
      const after = url.searchParams.get('start-after') ?? ''
      const left = [...objects.keys()].sort().filter((each) => each > after)
      const contents = left.slice(0, 1).map((each) => `<Contents><Key>${each}</Key></Contents>`)
      return new Response(
        `<?xml version="1.0"?><ListBucketResult><Name>games</Name><IsTruncated>${left.length > 1}</IsTruncated>${contents.join('')}</ListBucketResult>`,
        { headers: { 'Content-Type': 'application/xml' } },
      )
    },
  })
  try {
    const bucket = s3Bucket({
      endpoint: s3.url.origin,
      bucket: 'games',
      accessKeyId: 'id',
      secretAccessKey: 'secret',
    })
    const names = [key(1), key(2), key(3)]
    for (const name of names) {
      await bucket.put(name, new Uint8Array([1, 2]))
    }
    expect(objects.get(key(1))).toEqual(new Uint8Array([1, 2]))
    expect(await Array.fromAsync(bucket.keys())).toEqual(names)
    await bucket.delete(key(2))
    expect(await Array.fromAsync(bucket.keys())).toEqual([key(1), key(3)])
  } finally {
    await s3.stop(true)
  }
})

test('an upload that times out is cancelled', async () => {
  const cancelled = Promise.withResolvers<void>()
  const s3 = Bun.serve({
    port: 0,
    fetch(request) {
      return new Promise<Response>((resolve) => {
        request.signal.addEventListener('abort', () => {
          cancelled.resolve()
          resolve(new Response())
        })
      })
    },
  })
  try {
    const config = { endpoint: s3.url.origin, bucket: 'games', accessKeyId: 'id' }
    const bucket = s3Bucket({ ...config, secretAccessKey: 'secret' }, 200)
    await expect(bucket.put(key(1), new Uint8Array([1]))).rejects.toThrow()
    await cancelled.promise
  } finally {
    await s3.stop(true)
  }
})
