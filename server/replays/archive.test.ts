import { expect, spyOn, test } from 'bun:test'
import { mkdtempSync, readFileSync, readdirSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Logger } from '../platform/log.ts'
import { OPERATOR_TOKEN, testServer } from '../test/test-support.ts'
import { ReplayArchive, s3Bucket, unpackReplay, type ArchiveBucket } from './archive.ts'
import { ReplayStorageCapacityExceeded } from './quota.ts'
import { MatchReplayStore, ReplayNotStored, type ReplayStoreConfig } from './store.ts'

const MINUTE = 60_000
const DEVICE = '0bed291b-fb16-49a0-94ad-2c4a97300f90'
const OTHER_DEVICE = '1bed291b-fb16-49a0-94ad-2c4a97300f90'
const ACCOUNT = '2bed291b-fb16-49a0-94ad-2c4a97300f90'
const ATTEMPT = '3bed291b-fb16-49a0-94ad-2c4a97300f90'
const REPORT = '91c4b7e2-55a0-4d3b-8a53-6f0d2c1b7e94'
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
  async get(key: string) {
    if (this.down) {
      throw new Error('bucket unreachable')
    }
    return this.files.get(key) ?? null
  }
  async *keys(prefix = '') {
    yield* [...this.files.keys()].sort().filter((key) => key.startsWith(prefix))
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
    const store = new MatchReplayStore({ root, archived: true, ...config }, () => clock.now)
    return { store, archive: new ReplayArchive(store, bucket, () => clock.now) }
  }
  return { root, clock, bucket, open, ...open() }
}

function send(
  store: MatchReplayStore,
  game: number,
  seq: number,
  { complete = false, deviceId = DEVICE, accountId = null as string | null, padding = 0 } = {},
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
    context: { execution: 'browser', attemptId: ATTEMPT, matchId: id(game), gameType: 'commander' },
  }
  const body = new TextEncoder().encode(JSON.stringify(chunk))
  return store.ingestBrowserChunk({ deviceId, accountId }, id(game), seq - 1, body)
}

const key = (game: number) => `2026/12/27/${id(game)}.jsonl.zst`

/** The key of a game archived while keys still named the player. */
const namedKey = (game: number, device = DEVICE, account = '') =>
  `2026/12/27/${id(game)}.${device}.${account}.jsonl.zst`

test('a finished game moves to the archive at once and reads the same there', async () => {
  const { root, bucket, store, archive } = fixture()
  await send(store, 1, 1)
  await archive.run()
  expect(bucket.files.size).toBe(0)
  await send(store, 1, 2, { complete: true })
  const exported = (await store.export(id(1)))!
  bucket.down = true
  await archive.run()
  expect(await store.export(id(1))).toEqual(exported)
  bucket.down = false
  await archive.run()
  expect([...bucket.files.keys()]).toEqual([key(1)])
  expect(readdirSync(root)).toEqual([])
  expect(store.health().bytesUsed).toBe(0)
  expect(exported.events).toHaveLength(2)
  expect(await archive.find(id(1))).toEqual(exported)
  expect(archive.health()).toMatchObject({ pending: 0, archived: 1, failures: 1 })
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

test('an unfinished game stays for the player to go on with, and leaves after six silent hours', async () => {
  const { root, bucket, clock, store, archive } = fixture()
  await send(store, 1, 1)
  const lastWrite = Date.now()
  clock.now = lastWrite + 31 * MINUTE
  await archive.run()
  const before = (await store.export(id(1)))!
  clock.now = lastWrite + 355 * MINUTE
  await store.cleanup()
  expect(await store.export(id(1))).toEqual(before)

  clock.now = lastWrite + 361 * MINUTE
  await store.cleanup()
  expect(readdirSync(root)).toEqual([])
  expect(await store.export(id(1))).toBeNull()
  expect(await archive.find(id(1))).toEqual(before)
  await expect(send(store, 1, 2)).rejects.toBeInstanceOf(ReplayNotStored)
  expect(bucket.files.size).toBe(1)
})

test('an unfinished game waits for its archive copy however long that takes', async () => {
  const { root, bucket, clock, store, archive } = fixture()
  await send(store, 1, 1)
  bucket.down = true
  clock.now += 30 * 24 * 60 * MINUTE
  await archive.run()
  await store.cleanup()
  expect(readdirSync(root)).toHaveLength(2)
})

test('a start sent again cannot replace a longer or finished archived game', async () => {
  const { root, bucket, clock, store, archive } = fixture()
  await send(store, 1, 1)
  await send(store, 1, 2, { complete: true })
  await archive.run()
  const whole = bucket.files.get(key(1))!

  await send(store, 1, 1)
  clock.now += 31 * MINUTE
  await archive.run()
  expect(bucket.files.get(key(1))).toBe(whole)
  expect(archive.health().pending).toBe(0)

  // The same end, without the result.
  await send(store, 1, 2)
  clock.now += 31 * MINUTE
  await archive.run()
  expect(bucket.files.get(key(1))).toBe(whole)

  // The whole game again leaves the disk like any finished one.
  await send(store, 1, 3, { complete: true })
  await archive.run()
  expect((await archive.find(id(1)))!.events).toHaveLength(3)
  expect(readdirSync(root)).toEqual([])
})

test('a game archived today is found in every time zone', async () => {
  const { clock, store, archive } = fixture()
  clock.now = Date.parse('2026-12-29T02:00:00Z')
  await send(store, 1, 1, { complete: true })
  await archive.run()
  const zone = process.env['TZ']
  try {
    for (const away of ['Asia/Tokyo', 'America/Los_Angeles']) {
      process.env['TZ'] = away
      expect(await archive.find(id(1))).not.toBeNull()
    }
  } finally {
    process.env['TZ'] = zone ?? 'UTC'
  }
})

test('a game with two archive copies is found by its most complete one, whatever their days', async () => {
  const { bucket, clock, store, archive } = fixture()
  await send(store, 1, 1)
  await send(store, 1, 2)
  clock.now += 31 * MINUTE
  await archive.run()
  const longer = (await store.export(id(1)))!
  // An older version added an id of its own to the second copy's key.
  const [[name, bytes]] = [...bucket.files] as [[string, Uint8Array]]
  bucket.files.delete(name)
  bucket.files.set(name.replace('.jsonl', `.${crypto.randomUUID()}.jsonl`), bytes)

  const other = new MatchReplayStore(
    { root: mkdtempSync(join(tmpdir(), 'replay-archive-')) },
    () => clock.now,
  )
  await send(other, 1, 1, { complete: true })
  await send(other, 2, 1, { complete: true })
  await new ReplayArchive(other, bucket).run()
  expect(bucket.files.size).toBe(3)
  expect(await archive.find(id(1))).toEqual(longer)
  expect(await archive.find(id(3))).toBeNull()
})

test('a full disk with the archive down refuses parts and deletes nothing, until the archive is back', async () => {
  const { root, bucket, clock, store, archive } = fixture({
    maxBytes: 100_000,
    maxMatchBytes: 100_000,
  })
  bucket.down = true
  await send(store, 1, 1, { complete: true, padding: 45_000 })
  await send(store, 2, 1, { padding: 45_000 })
  const files = readdirSync(root).sort()
  const refused = () =>
    expect(send(store, 3, 1, { padding: 45_000 })).rejects.toBeInstanceOf(
      ReplayStorageCapacityExceeded,
    )
  await refused()
  clock.now += 24 * 60 * MINUTE
  await archive.run()
  await store.cleanup()
  await refused()
  expect(readdirSync(root).sort()).toEqual(files)

  bucket.down = false
  await archive.run()
  expect(await send(store, 3, 1, { padding: 45_000 })).toBe(1)
})

test('a game that goes on during its upload is archived again', async () => {
  const { bucket, clock, store, archive } = fixture()
  await send(store, 1, 1)
  clock.now += 30 * MINUTE
  const put = spyOn(bucket, 'put').mockImplementationOnce(async () => {
    await send(store, 1, 2, { complete: true })
  })
  await archive.run()
  expect((await store.export(id(1)))!.events).toHaveLength(2)
  expect(archive.health().pending).toBe(1)
  await archive.run()
  expect(put).toHaveBeenCalledTimes(2)
  expect((await unpackReplay(bucket.files.get(key(1))!)).events).toHaveLength(2)
})

test('failed uploads are retried, also after a restart, and archived games are not sent again', async () => {
  const { bucket, store, archive, open } = fixture()
  await send(store, 1, 1, { complete: true })
  await send(store, 2, 1, { complete: true })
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
  body.context = { ...chunk.context!, attemptId: ATTEMPT }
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

test('a new status alone starts the six silent hours again', async () => {
  const { root, clock, store, archive } = fixture()
  await send(store, 1, 1)
  const played = (await store.export(id(1)))!
  const segment = readdirSync(root).find((file) => !file.endsWith('.json'))!
  const longAgo = new Date(Date.now() - 7 * 60 * MINUTE)
  utimesSync(join(root, segment), longAgo, longAgo)

  const body = { ...played, batches: [], cards: {}, responses: [], events: [] }
  body.context = { ...played.context!, attemptId: ATTEMPT }
  await store.ingestBrowserChunk(
    { deviceId: DEVICE, accountId: null },
    id(1),
    1,
    new TextEncoder().encode(JSON.stringify(body)),
  )
  clock.now = Date.now() + 31 * MINUTE
  await archive.run()
  expect(archive.health()).toMatchObject({ pending: 0, archived: 1 })
  await store.cleanup()
  expect(await send(store, 1, 2)).toBe(2)
})

test('an operator reads the same game before and after it leaves the disk', async () => {
  const { root, store, archive } = fixture()
  const server = testServer({ replays: store, replayArchive: archive })
  const read = (game: number) =>
    server.request(`/api/operator/replays/${id(game)}`, {
      headers: { Authorization: `Bearer ${OPERATOR_TOKEN}` },
    })
  try {
    await send(store, 1, 1, { complete: true })
    const before = await read(1)
    expect(before.status).toBe(200)
    await archive.run()
    expect(readdirSync(root)).toEqual([])
    const after = await read(1)
    expect(after.status).toBe(200)
    expect(await after.json()).toEqual(await before.json())
    expect((await read(2)).status).toBe(404)
  } finally {
    await server.stop()
  }
})

test('an operator deletes one game by its id, on disk and archived', async () => {
  const { bucket, clock, store, archive } = fixture()
  const server = testServer({ replays: store, replayArchive: archive })
  const path = (game: number) => `/api/operator/replays/${id(game)}`
  const operator = { Authorization: `Bearer ${OPERATOR_TOKEN}` }
  const remove = async (game: number) =>
    (await server.request(path(game), { method: 'DELETE', headers: operator })).json()
  try {
    // An archived copy stays on disk while the player can go on with the game.
    await send(store, 1, 1)
    await send(store, 2, 1)
    clock.now += 31 * MINUTE
    await archive.run()
    bucket.files.set(namedKey(1), bucket.files.get(key(1))!)
    await send(store, 3, 1)

    expect((await server.request(path(1), { method: 'DELETE' })).status).toBe(404)
    expect(bucket.files.size).toBe(3)
    expect(await remove(1)).toEqual({ stored: true, archived: 2 })
    expect(await remove(1)).toEqual({ stored: false, archived: 0 })
    expect(await remove(3)).toEqual({ stored: true, archived: 0 })
    expect((await server.request(path(1), { headers: operator })).status).toBe(404)
    expect((await server.request(path(2), { headers: operator })).status).toBe(200)
    expect([...bucket.files.keys()]).toEqual([key(2)])
  } finally {
    await server.stop()
  }
})

test('a game deleted while it is being archived is gone from both', async () => {
  const { root, bucket, store, archive } = fixture()
  await send(store, 1, 1, { complete: true })
  const uploading = Promise.withResolvers<void>()
  const upload = Promise.withResolvers<void>()
  const put = bucket.put.bind(bucket)
  spyOn(bucket, 'put').mockImplementationOnce(async (name, bytes) => {
    uploading.resolve()
    await upload.promise
    await put(name, bytes)
  })
  const pass = archive.run()
  await uploading.promise
  expect(await store.delete(id(1))).toBe(true)
  const deleted = archive.delete(id(1))
  upload.resolve()
  expect(await deleted).toBe(1)
  await pass
  expect(bucket.files.size).toBe(0)
  expect(readdirSync(root)).toEqual([])
})

test('an archived game says nothing about who played it and keeps all it needs to run again', async () => {
  const { bucket, store, archive } = fixture()
  const run = {
    seed: 42,
    seat1Deck: '60 Forest',
    seat2Deck: '60 Mountain',
    additionalAiDecks: ['60 Island'],
    people: [1, 3],
    frontendBuild: 'web-1',
    engineBuild: 'engine-1',
    aiCuts: [4],
    aiCutsAt: [1],
    aiCutsReplayed: 0,
  }
  const inputs = {
    batches: [{ messages: [{ gameStateId: 1 }] }],
    cards: { 10: 'Forest' },
    responses: [{ respId: 1, payload: 'AQID' }],
    events: [
      { seq: 1, timeMs: 7, direction: 'inbound', seatId: 1, batchIndex: 0, random: 12 },
      { seq: 2, timeMs: 9, direction: 'inbound', seatId: 3, batchIndex: 0 },
    ],
  }
  const status = { complete: true, reason: 'completed', truncated: false }
  const chunk = {
    version: 2,
    label: 'Browser match',
    source: 'forge-web-browser',
    viewerSeatId: 1,
    matchId: id(1),
    release: 'test',
    ...inputs,
    status,
    context: {
      execution: 'browser',
      attemptId: ATTEMPT,
      matchId: id(1),
      gameType: 'commander',
      ...run,
    },
  }
  // A page from before this change still names the player's report.
  const sent = { ...chunk, status: { ...status, reportId: REPORT } }
  const body = new TextEncoder().encode(JSON.stringify(sent))
  await store.ingestBrowserChunk({ deviceId: DEVICE, accountId: ACCOUNT }, id(1), 0, body)
  const exported = (await store.export(id(1)))!
  await archive.run()

  const [[name, bytes]] = [...bucket.files] as [[string, Uint8Array]]
  const file = name + new TextDecoder().decode(await Bun.zstdDecompress(bytes))
  for (const player of [DEVICE, ACCOUNT, ATTEMPT, REPORT]) {
    expect(file).not.toContain(player)
  }
  const archived = (await archive.find(id(1)))!
  expect(archived).toEqual(exported)
  expect(archived).toMatchObject({ ...inputs, status, context: { gameType: 'commander', ...run } })
})

test('an operator deletes the games of one device or account that name it, on disk and archived', async () => {
  const error = spyOn(Logger.prototype, 'error').mockImplementation(() => {})
  const { root, bucket, store, archive } = fixture()
  const server = testServer({ replays: store, replayArchive: archive })
  try {
    await send(store, 1, 1, { complete: true })
    await send(store, 2, 1, { complete: true, deviceId: OTHER_DEVICE, accountId: ACCOUNT })
    await send(store, 3, 1, { complete: true, deviceId: OTHER_DEVICE })
    await archive.run()
    for (const [game, name] of [
      [1, namedKey(1)],
      [2, namedKey(2, OTHER_DEVICE, ACCOUNT)],
      [3, namedKey(3, OTHER_DEVICE)],
    ] as const) {
      bucket.files.set(name, bucket.files.get(key(game))!)
      bucket.files.delete(key(game))
    }
    await send(store, 4, 1, { deviceId: OTHER_DEVICE, accountId: ACCOUNT })
    await send(store, 5, 1)
    await send(store, 6, 1, { deviceId: OTHER_DEVICE })

    const path = '/api/operator/player-replays/delete'
    const operator = { Authorization: `Bearer ${OPERATOR_TOKEN}` }
    expect((await server.post(path, { deviceId: DEVICE })).status).toBe(404)
    expect((await server.post(path, {}, operator)).ok).toBe(false)
    expect(bucket.files.size).toBe(3)

    const byAccount = await server.post(path, { accountId: ACCOUNT }, operator)
    expect(await byAccount.json()).toEqual({ stored: 1, failed: 0, archived: 1 })
    expect([...bucket.files.keys()]).toEqual([namedKey(1), namedKey(3, OTHER_DEVICE)])
    // A damaged record is reported and does not stop the rest.
    writeFileSync(join(root, `${id(6)}.browser-meta.json`), '{')
    const byDevice = await server.post(path, { deviceId: DEVICE }, operator)
    expect(await byDevice.json()).toEqual({ stored: 1, failed: 1, archived: 1 })
    expect([...bucket.files.keys()]).toEqual([namedKey(3, OTHER_DEVICE)])
    expect(await store.export(id(1))).toBeNull()
    expect(await store.export(id(5))).toBeNull()
  } finally {
    error.mockRestore()
    await server.stop()
  }
})

test('the S3 bucket writes, reads, lists every page and deletes', async () => {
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
      if (name) {
        const object = objects.get(name)
        return object ? new Response(new Uint8Array(object)) : new Response(null, { status: 404 })
      }
      const prefix = url.searchParams.get('prefix') ?? ''
      const after = url.searchParams.get('start-after') ?? ''
      const left = [...objects.keys()]
        .sort()
        .filter((each) => each > after && each.startsWith(prefix))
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
    expect(await bucket.get(key(1))).toEqual(new Uint8Array([1, 2]))
    expect(await bucket.get(key(4))).toBeNull()
    expect(await Array.fromAsync(bucket.keys())).toEqual(names)
    expect(await Array.fromAsync(bucket.keys(`2026/12/27/${id(2)}.`))).toEqual([key(2)])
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
