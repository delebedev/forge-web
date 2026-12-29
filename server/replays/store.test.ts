import { describe, expect, test } from 'bun:test'
import {
  appendFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { MatchReplayStore, type ReplayStoreConfig } from './store.ts'

const HOUR = 3_600_000
const DAY = 24 * HOUR
const ATTEMPT_ID = '44444444-4444-4444-8444-444444444444'
const DEVICE = { deviceId: 'device-1', accountId: null }
const incompressible = (length: number) =>
  Buffer.from(crypto.getRandomValues(new Uint8Array(length)))
    .toString('base64')
    .slice(0, length)
const matchId = (index = 1) => `browser-11111111-1111-4111-8111-11111111111${index}`

interface ChunkOptions {
  index?: number
  complete?: boolean
  reportId?: string | null
  empty?: boolean
  padding?: number
}

function chunkBundle(
  seq: number,
  { index = 1, complete = false, reportId = null, empty = false, padding = 0 }: ChunkOptions = {},
) {
  const id = matchId(index)
  return {
    version: 2,
    label: 'Browser match',
    source: 'forge-web-browser',
    viewerSeatId: 1,
    matchId: id,
    release: 'test',
    batches: empty ? [] : [{ messages: [{ seq }] }],
    cards: empty
      ? {}
      : { [`card-${seq}`]: padding === 0 ? `Card ${seq}` : incompressible(padding) },
    responses: [],
    events: empty
      ? []
      : [{ seq, timeMs: seq * 1000, direction: 'outbound', seatId: 1, batchIndex: seq - 1 }],
    status: { complete, reason: complete ? 'completed' : 'streaming', truncated: false, reportId },
    context: { execution: 'browser', attemptId: ATTEMPT_ID, matchId: id, gameType: 'constructed' },
  }
}

const chunk = (seq: number, options?: ChunkOptions) =>
  new TextEncoder().encode(JSON.stringify(chunkBundle(seq, options)))

function fixture(config: Partial<ReplayStoreConfig> = {}) {
  const root = mkdtempSync(join(tmpdir(), 'replay-store-'))
  const clock = { now: Date.now() }
  const open = () =>
    new MatchReplayStore({ root, maxMatchBytes: 64 * 1024, ...config }, () => clock.now)
  return { root, clock, open, store: open() }
}

const segment = (root: string, index = 1) => join(root, `${matchId(index)}.browser-0.chunks.gz`)
const stored = (root: string) =>
  readdirSync(root).reduce((sum, name) => sum + statSync(join(root, name)).size, 0)

describe('appended journals', () => {
  test('each chunk appends without rewriting and exports in order', async () => {
    const { root, store } = fixture()
    let before = new Uint8Array()
    for (let seq = 1; seq <= 20; seq++) {
      expect(await store.ingestBrowserChunk(DEVICE, matchId(), seq - 1, chunk(seq))).toBe(seq)
      const after = readFileSync(segment(root))
      expect(after.subarray(0, before.length)).toEqual(Buffer.from(before))
      expect(after.length).toBeGreaterThan(before.length)
      before = after
    }
    const exported = (await store.export(matchId()))!
    expect(exported.events.map((event) => event.seq)).toEqual(
      Array.from({ length: 20 }, (_, i) => i + 1),
    )
    expect(Object.keys(exported.cards)).toHaveLength(20)
    expect(exported.context).toMatchObject({ deviceId: 'device-1', accountId: null })
    expect(store.health().bytesUsed).toBe(stored(root))
  })

  test('an unreadable commit record neither restarts the journal nor lets cleanup delete it', async () => {
    const { root, clock, store } = fixture()
    await store.ingestBrowserChunk(DEVICE, matchId(), 0, chunk(1))
    const before = readFileSync(segment(root))
    writeFileSync(join(root, `${matchId()}.browser-meta.json`), '{')
    await expect(
      store.ingestBrowserChunk(DEVICE, matchId(), 0, chunk(1, { padding: 100 })),
    ).rejects.toThrow()
    clock.now += HOUR
    await store.cleanup()
    expect(readFileSync(segment(root))).toEqual(before)
  })

  test('an unacknowledged tail is discarded by the next append', async () => {
    const { root, store } = fixture()
    await store.ingestBrowserChunk(DEVICE, matchId(), 0, chunk(1))
    appendFileSync(
      segment(root),
      gzipSync('{"batches":[],"cards":{"ghost":1},"responses":[],"events":[]}\n'),
    )
    await store.ingestBrowserChunk(DEVICE, matchId(), 1, chunk(2))
    expect(Object.keys((await store.export(matchId()))!.cards)).toEqual(['card-1', 'card-2'])
  })

  test('the AI cuts of later chunks and the random position of inputs are kept', async () => {
    const { open, store } = fixture()
    const send = (seq: number, cuts: object, random?: number) => {
      const body = chunkBundle(seq)
      return store.ingestBrowserChunk(
        DEVICE,
        matchId(),
        seq - 1,
        new TextEncoder().encode(
          JSON.stringify({
            ...body,
            events: body.events.map((event) => ({ ...event, direction: 'inbound', random })),
            context: { ...body.context, ...cuts },
          }),
        ),
      )
    }
    await send(1, { aiCuts: [], aiCutsAt: [], aiCutsReplayed: 0 }, 12)
    await send(2, { aiCuts: [4], aiCutsAt: [1], aiCutsReplayed: 0 })
    // The match resumed: the replay carried cut 4 over, and the AI was cut off again.
    await send(3, { aiCuts: [4, 9], aiCutsAt: [2, 3], aiCutsReplayed: 1 }, 40)
    // A retry of a chunk sent before its input's position was known still matches.
    expect(await send(2, { aiCuts: [4], aiCutsAt: [1], aiCutsReplayed: 0 }, 20)).toBe(3)
    const exported = (await open().export(matchId()))!
    expect(exported.context).toMatchObject({
      deviceId: 'device-1',
      aiCuts: [4, 9],
      aiCutsAt: [2, 3],
      aiCutsReplayed: 1,
    })
    expect(exported.events.map((event) => event.random)).toEqual([12, undefined, 40])

    // The browser leaves the list out once a cut may be missing, and an older one never sends it.
    await send(4, {})
    expect((await open().export(matchId()))!.context).not.toHaveProperty('aiCuts')
  })

  test('a status-only chunk commits status and drops an unacknowledged tail', async () => {
    const { root, store } = fixture()
    await store.ingestBrowserChunk(DEVICE, matchId(), 0, chunk(1, { empty: true, complete: true }))
    expect(existsSync(segment(root))).toBe(true)
    expect((await store.export(matchId()))!.status).toMatchObject({
      complete: true,
      reason: 'completed',
    })
    const { store: first, root: otherRoot, open } = fixture()
    await first.ingestBrowserChunk(DEVICE, matchId(), 0, chunk(1))
    const committed = statSync(segment(otherRoot)).size
    appendFileSync(segment(otherRoot), 'garbage')
    const other = open()
    await other.ingestBrowserChunk(DEVICE, matchId(), 1, chunk(2, { empty: true, complete: true }))
    expect(statSync(segment(otherRoot)).size).toBe(committed)
    expect(other.health().bytesUsed).toBe(stored(otherRoot))
  })

  test('a completed replay acknowledges an exact retry and refuses further changes', async () => {
    const { store } = fixture()
    await store.ingestBrowserChunk(DEVICE, matchId(), 0, chunk(1))
    await store.ingestBrowserChunk(DEVICE, matchId(), 1, chunk(2, { complete: true }))
    expect(await store.ingestBrowserChunk(DEVICE, matchId(), 0, chunk(1))).toBe(2)
    const changed = chunkBundle(1)
    changed.events[0]!.timeMs = 7
    await expect(
      store.ingestBrowserChunk(
        DEVICE,
        matchId(),
        0,
        new TextEncoder().encode(JSON.stringify(changed)),
      ),
    ).rejects.toThrow('Replay chunk conflicts with stored sequence')
    await expect(store.ingestBrowserChunk(DEVICE, matchId(), 2, chunk(3))).rejects.toThrow(
      'Replay is already complete',
    )
    expect((await store.export(matchId()))!.events).toHaveLength(2)
  })

  test('a gap leaves the journal ready for the missing chunk', async () => {
    const { store } = fixture()
    await store.ingestBrowserChunk(DEVICE, matchId(), 0, chunk(1))
    await expect(store.ingestBrowserChunk(DEVICE, matchId(), 2, chunk(3))).rejects.toThrow(
      'Replay chunk has a gap',
    )
    expect(await store.ingestBrowserChunk(DEVICE, matchId(), 1, chunk(2))).toBe(2)
    expect(await store.ingestBrowserChunk(DEVICE, matchId(), 2, chunk(3))).toBe(3)
    expect((await store.export(matchId()))!.events.map((event) => event.seq)).toEqual([1, 2, 3])
  })

  test('a journal stays with its original device and retains the opening account', async () => {
    const { store } = fixture()
    await store.ingestBrowserChunk(
      { deviceId: 'device-1', accountId: 'account-1' },
      matchId(),
      0,
      chunk(1),
    )
    await expect(
      store.ingestBrowserChunk(
        { deviceId: 'device-2', accountId: 'account-1' },
        matchId(),
        1,
        chunk(2),
      ),
    ).rejects.toThrow('Replay belongs to another player')
    await store.ingestBrowserChunk(
      { deviceId: 'device-1', accountId: 'account-2' },
      matchId(),
      1,
      chunk(2),
    )
    expect((await store.export(matchId()))!.context).toMatchObject({
      deviceId: 'device-1',
      accountId: 'account-1',
    })
  })

  test('unsupported formats and oversized matches are refused', async () => {
    const { store } = fixture()
    const draft = {
      ...chunkBundle(1),
      context: { ...chunkBundle(1).context, gameType: 'gauntlet' },
    }
    await expect(
      store.ingestBrowserChunk(
        DEVICE,
        matchId(),
        0,
        new TextEncoder().encode(JSON.stringify(draft)),
      ),
    ).rejects.toThrow('Invalid replay format')
    await store.ingestBrowserChunk(DEVICE, matchId(), 0, chunk(1, { padding: 30_000 }))
    await store.ingestBrowserChunk(DEVICE, matchId(), 1, chunk(2, { padding: 30_000 }))
    await expect(
      store.ingestBrowserChunk(DEVICE, matchId(), 2, chunk(3, { padding: 6_000 })),
    ).rejects.toThrow('Replay match quota exceeded')
  })
})

test('without an archive a match expires after seven days', async () => {
  const { root, clock, store } = fixture()
  await store.ingestBrowserChunk(DEVICE, matchId(), 0, chunk(1, { complete: true }))
  clock.now += 7 * DAY - 1
  await store.cleanup()
  expect(readdirSync(root)).toHaveLength(2)
  clock.now += 1
  await store.cleanup()
  expect(readdirSync(root)).toEqual([])
  expect(store.health()).toEqual({ bytesUsed: 0, maxBytes: 512 * 1024 * 1024 })
})

describe('files of the previous version', () => {
  test('pins go at once, and matches stay readable until they leave', async () => {
    const { root, clock, store } = fixture({ archived: true })
    await store.ingestBrowserChunk(DEVICE, matchId(), 0, chunk(1, { complete: true }))
    const record = join(root, `${matchId()}.browser-meta.json`)
    const metadata = JSON.parse(readFileSync(record, 'utf8'))
    metadata.artifacts = []
    metadata.journal.status.pinnedUntilMs = null
    metadata.journal.restart = { id: ATTEMPT_ID, more: false, archiveId: ATTEMPT_ID }
    writeFileSync(record, JSON.stringify(metadata))
    writeFileSync(join(root, `${matchId()}.pin.json`), '{}')
    await store.cleanup()
    expect(readdirSync(root)).toHaveLength(2)
    expect((await store.export(matchId()))!.events).toHaveLength(1)

    writeFileSync(record, JSON.stringify({ ...metadata, archived: true }))
    clock.now += HOUR
    await store.cleanup()
    expect(readdirSync(root)).toEqual([])
    expect(store.pending).toBe(0)
  })

  test('maintenance removes idle uncommitted segments and temporary files', async () => {
    const { root, clock, store } = fixture()
    writeFileSync(join(root, `${matchId(2)}.browser-0.chunks.gz`), 'uncommitted')
    writeFileSync(join(root, `.${matchId(1)}.pin.json.1.tmp`), 'partial')
    await store.cleanup()
    expect(readdirSync(root)).toHaveLength(2)
    clock.now += HOUR
    await store.cleanup()
    expect(readdirSync(root)).toEqual([])
  })
})

describe('two servers on one folder', () => {
  test('a match goes on where the other server left it, and maintenance finds what that one wrote', async () => {
    const { root, open, store: old } = fixture()
    const next = open()
    next.startMaintenance()
    await next.ingestBrowserChunk(DEVICE, matchId(1), 0, chunk(1))
    expect(await old.ingestBrowserChunk(DEVICE, matchId(1), 1, chunk(2))).toBe(2)
    expect(await next.ingestBrowserChunk(DEVICE, matchId(1), 2, chunk(3))).toBe(3)
    // An answer lost with the old server: the page sends the chunk again.
    expect(await next.ingestBrowserChunk(DEVICE, matchId(1), 1, chunk(2))).toBe(3)
    await old.ingestBrowserChunk(DEVICE, matchId(2), 0, chunk(1, { index: 2, complete: true }))
    await old.close()
    expect(next.pending).toBe(1)

    next.startMaintenance()
    expect((await next.export(matchId(1)))!.events.map(({ seq }) => seq)).toEqual([1, 2, 3])
    expect(next.pending).toBe(2)
    expect(next.dueForArchive()).toEqual([matchId(2)])
    expect(next.health().bytesUsed).toBe(stored(root))
    await next.close()
  })

  test('closing waits for accepted chunks and leaves commit records to the next server', async () => {
    const { root, store, open } = fixture()
    await store.ingestBrowserChunk(DEVICE, matchId(1), 0, chunk(1, { complete: true }))
    const archiving = (await store.readForArchive(matchId(1)))!
    void store.ingestBrowserChunk(DEVICE, matchId(2), 0, chunk(1, { index: 2 }))
    await store.close()
    // Looks at the disk at once: anything awaited here would give the chunk time to arrive.
    expect(readdirSync(root).some((name) => name.startsWith(matchId(2)))).toBe(true)
    const next = open()
    expect((await next.export(matchId(2)))!.events).toHaveLength(1)
    await store.markArchived(archiving)
    await next.cleanup()
    expect(next.pending).toBe(2)
  })
})

test('maintenance forgets a due match that another server removed', async () => {
  const { root, store } = fixture()
  await store.ingestBrowserChunk(DEVICE, matchId(1), 0, chunk(1, { complete: true }))
  for (const name of readdirSync(root)) {
    rmSync(join(root, name))
  }
  await store.cleanup()
  expect(store.pending).toBe(0)
  await store.close()
})

test('a full storage queue is busy instead of buffering', async () => {
  const { store } = fixture()
  const pending = Array.from({ length: 8 }, (_, index) =>
    store.ingestBrowserChunk(DEVICE, matchId(), index, chunk(index + 1)),
  )
  await expect(store.ingestBrowserChunk(DEVICE, matchId(), 8, chunk(9))).rejects.toThrow(
    'Replay storage is busy; retry later',
  )
  expect(await Promise.all(pending)).toEqual([1, 2, 3, 4, 5, 6, 7, 8])
})
