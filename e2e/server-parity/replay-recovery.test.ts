import { expect, test } from 'bun:test'
import { randomBytes } from 'node:crypto'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { BrowserReplayCollector } from '../../client/src/engine/replay/browser-replay-collector'
import {
  BrowserReplayStreamer,
  type ReplayClock,
} from '../../client/src/engine/replay/browser-replay-streamer'
import { storedDeliveryRecords } from '../../client/src/engine/replay/replay-continuation'
import { pageStorage } from '../../client/src/shared/browser-storage'
import { MatchReplayStore } from '../../server/replays/store'
import { OPERATOR_TOKEN, testServer } from '../../server/test/test-support'
import { ExportSchema } from './support'

test.each(['live', 'rebuilt'])('%s streamer restores an evicted prefix over HTTP', async (mode) => {
  let now = Date.parse('2026-12-01T00:00:00Z')
  const store = new MatchReplayStore(
    {
      root: mkdtempSync(join(tmpdir(), 'replay-recovery-')),
      maxBytes: 100_000,
      maxMatchBytes: 100_000,
    },
    () => now,
  )
  const server = testServer({ replays: store })
  const matchId = `browser-${crypto.randomUUID()}`
  const device = crypto.randomUUID()
  const attemptId = crypto.randomUUID()
  const records = storedDeliveryRecords(pageStorage(() => null))
  const time: ReplayClock = {
    now: () => now,
    random: () => 0,
    schedule: () => 0 as unknown as ReturnType<typeof setTimeout>,
    cancel: () => {},
  }
  const sent: [string | null, number][] = []
  const reports: string[] = []
  const stream = (journal: BrowserReplayCollector) =>
    new BrowserReplayStreamer(
      journal,
      matchId,
      (async (input, init) => {
        const headers = new Headers(init?.headers)
        headers.set('X-Device-Id', device)
        const response = await server.request(String(input), { ...init, headers })
        sent.push([headers.get('X-Replay-After-Seq'), response.status])
        return response
      }) as typeof fetch,
      undefined,
      time,
      undefined,
      (_error, message) => reports.push(message),
      records,
    )
  const journal = (id = matchId) =>
    new BrowserReplayCollector({
      execution: 'browser',
      matchId: id,
      attemptId,
      gameType: 'constructed',
    })
  const inspect = (id = matchId) =>
    server.request(`/api/operator/replays/${id}`, {
      headers: { Authorization: `Bearer ${OPERATOR_TOKEN}` },
    })
  const occupy = async (size: number, reportId?: string) => {
    const id = `browser-${crypto.randomUUID()}`
    const data = journal(id)
    data.incoming([{ padding: randomBytes(size).toString('base64') }])
    const result = await server.post(
      `/api/browser-replays/${id}/chunks`,
      data.chunk(0, 0, 0, 'streaming', reportId),
      {
        'X-Device-Id': device,
        'X-Replay-After-Seq': '0',
      },
    )
    expect([result.status, await result.text()]).toEqual([200, '1'])
    return id
  }

  try {
    const initialFrame = { value: randomBytes(20_000).toString('base64') }
    const prefix = journal()
    prefix.incoming([initialFrame])
    prefix.outgoing(Uint8Array.of(1))
    const first = stream(prefix)
    expect(await first.flush()).toBe(true)
    expect(records.read(matchId)?.acked?.seq).toBe(2)
    now++
    const pinned = await occupy(0, 'keep-me')
    await occupy(40_000)
    now += 16 * 60_000
    await occupy(65_000)
    expect(store.health().evictions).toBe(2)
    expect((await inspect()).status).toBe(404)

    let current = prefix
    let delivery = first
    if (mode === 'rebuilt') {
      first.handOff()
      current = journal()
      current.incoming([initialFrame])
      current.outgoing(Uint8Array.of(1))
      current.markResume()
      current.incoming([{ resync: true }])
      delivery = stream(current)
    }
    current.incoming([{ later: true }])
    current.outgoing(Uint8Array.of(2))
    expect(await delivery.flush('completed')).toBe(true)
    expect(sent).toEqual([
      ['0', 200],
      ['2', 400],
      ['0', 200],
    ])

    const expected = current.snapshot('completed')
    const recovered = ExportSchema.parse(await (await inspect()).json())
    expect(recovered.status).toMatchObject({
      complete: true,
      truncated: false,
      reason: 'completed',
    })
    expect(recovered.events.map(({ seq, batchIndex }) => ({ seq, batchIndex }))).toEqual(
      expected.events!.map(({ seq, batchIndex }) => ({ seq, batchIndex })),
    )
    expect(recovered.batches).toEqual(expected.batches)
    expect(recovered.responses).toEqual(expected.responses!)
    expect(reports).toEqual([])
    expect(ExportSchema.parse(await (await inspect(pinned)).json()).status.reportId).toBe('keep-me')
    delivery.handOff()
  } finally {
    await server.stop()
    await store.close()
  }
})
