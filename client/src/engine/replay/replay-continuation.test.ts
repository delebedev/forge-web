import { expect, test } from 'bun:test'
import { pageStorage } from '@shared/browser-storage'
import { BrowserReplayCollector } from './browser-replay-collector'
import { BrowserReplayStreamer, type ReplayClock } from './browser-replay-streamer'
import type { TranscriptEvent } from './gre-transcript'
import { storedBases, storedDeliveryRecords, type DeliveryRecords } from './replay-continuation'
import { RetiredReplayDeliveries } from './retired-replay-deliveries'

const MATCH = 'browser-continuation'

// The streamer's interval timer never fires here; each test flushes when it means to.
const still: ReplayClock = {
  now: () => 0,
  random: () => 0,
  schedule: () => 0 as unknown as ReturnType<typeof setTimeout>,
  cancel: () => {},
}

/** The replay endpoint's sequence rules: a resent prefix must match, and nothing may skip ahead. */
class JournalServer {
  events: TranscriptEvent[] = []
  batches: { messages: unknown[] }[] = []
  refusals: string[] = []
  /** Requests the server never answers or applies, as when the page goes with them in flight. */
  hold = false
  /** Requests the server applies but whose answers are lost. */
  dropAnswers = false

  upload = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    if (this.hold) {
      return new Promise<Response>((_, reject) =>
        init?.signal?.addEventListener('abort', () => reject(new Error('aborted'))),
      )
    }
    const after = Number((init?.headers as Record<string, string>)['X-Replay-After-Seq'])
    const chunk = JSON.parse(String(init?.body)) as {
      events: TranscriptEvent[]
      batches: { messages: unknown[] }[]
    }
    const refuse = (reason: string) => {
      this.refusals.push(reason)
      return new Response(reason, { status: 400 })
    }
    if (!chunk.events.every((event, index) => event.seq === after + index + 1)) {
      return refuse('not contiguous')
    }
    const committed = this.events.at(-1)?.seq ?? 0
    if (after < committed) {
      const written = this.events.filter(
        (event) => event.seq > after && event.seq <= after + chunk.events.length,
      )
      return JSON.stringify(written) === JSON.stringify(chunk.events)
        ? new Response(String(committed))
        : refuse('conflicts with stored sequence')
    }
    if (after !== committed) {
      return refuse('gap')
    }
    this.events.push(...chunk.events)
    this.batches.push(...chunk.batches)
    if (this.dropAnswers) {
      throw new TypeError('Failed to fetch')
    }
    return new Response(String(this.events.at(-1)?.seq ?? committed))
  }) as typeof fetch
}

const collector = () =>
  new BrowserReplayCollector({
    execution: 'browser',
    matchId: MATCH,
    attemptId: 'continuation-attempt',
    gameType: 'constructed',
  })

/** Turns `from` to `to`: the engine's frames for each, then the player's answer. */
function play(journal: BrowserReplayCollector, from: number, to: number) {
  for (let turn = from; turn <= to; turn++) {
    journal.incoming([{ turn }])
    journal.outgoing(new Uint8Array([turn]))
  }
}

/** The same match rebuilt after a reload or a recovery: the replay through `turns`, then its resync. */
function rebuilt(turns: number) {
  const journal = collector()
  play(journal, 1, turns)
  journal.markResume()
  journal.incoming([{ resync: turns }])
  return journal
}

function streamer(
  journal: BrowserReplayCollector,
  server: JournalServer,
  records: DeliveryRecords,
  reports: string[],
) {
  return new BrowserReplayStreamer(
    journal,
    MATCH,
    server.upload,
    () => {},
    still,
    new RetiredReplayDeliveries(),
    (_error, message) => reports.push(message),
    records,
  )
}

const pageRecords = () => storedDeliveryRecords(pageStorage(() => null))

test('a resumed match continues the stored journal after its acknowledged prefix', async () => {
  const server = new JournalServer()
  const records = pageRecords()
  const reports: string[] = []
  const first = collector()
  play(first, 1, 3)
  expect(await streamer(first, server, records, reports).flush()).toBe(true)
  // The page goes with turn 4 unsent.
  play(first, 4, 4)
  const stored = structuredClone(server.events)

  const resumed = rebuilt(4)
  play(resumed, 5, 5)
  const delivery = streamer(resumed, server, records, reports)
  expect(await delivery.flush('completed')).toBe(true)

  expect(server.refusals).toEqual([])
  expect(reports).toEqual([])
  // The stored prefix is untouched; the resync and later play follow it in one sequence.
  expect(server.events.slice(0, stored.length)).toEqual(stored)
  expect(server.events.map((event) => event.seq)).toEqual(
    Array.from({ length: server.events.length }, (_, index) => index + 1),
  )
  const resync = server.events[stored.length]!
  expect(server.batches[resync.batchIndex]).toEqual({ messages: [{ resync: 4 }] })
  expect(server.batches.at(-1)).toEqual({ messages: [{ turn: 5 }] })
  expect(server.events.at(-1)!.direction).toBe('inbound')
  expect(server.events.at(-2)!.batchIndex).toBe(server.batches.length - 1)
  expect(delivery.diagnostics()).toMatchObject({
    replay_state: 'acknowledged',
    replay_ack_seq: server.events.length,
  })
})

test('a recovery continues after a request its retired delivery left unanswered', async () => {
  const server = new JournalServer()
  const records = pageRecords()
  const reports: string[] = []
  const first = collector()
  play(first, 1, 2)
  const retiring = streamer(first, server, records, reports)
  expect(await retiring.flush()).toBe(true)
  play(first, 3, 3)
  server.hold = true
  const lost = retiring.flush('left')
  await Bun.sleep(0)
  retiring.handOff()
  expect(await lost).toBe(false)
  server.hold = false
  const stored = structuredClone(server.events)

  const recovered = rebuilt(3)
  expect(await streamer(recovered, server, records, reports).flush()).toBe(true)

  // The handed-over request might have been committed; it was not, so the server names the gap.
  expect(server.refusals).toEqual(['gap'])
  expect(reports).toEqual([])
  expect(server.events.slice(0, stored.length)).toEqual(stored)
  expect(server.events.map((event) => event.seq)).toEqual(
    Array.from({ length: server.events.length }, (_, index) => index + 1),
  )
  expect(server.batches[server.events[stored.length]!.batchIndex]).toEqual({
    messages: [{ resync: 3 }],
  })
})

test('a recovery continues after a request its retired delivery committed unanswered', async () => {
  const server = new JournalServer()
  const records = pageRecords()
  const reports: string[] = []
  const first = collector()
  play(first, 1, 2)
  const retiring = streamer(first, server, records, reports)
  expect(await retiring.flush()).toBe(true)
  play(first, 3, 3)
  server.dropAnswers = true
  expect(await retiring.flush('left')).toBe(false)
  retiring.handOff()
  server.dropAnswers = false
  const stored = structuredClone(server.events)
  expect(stored).toHaveLength(6)

  expect(await streamer(rebuilt(3), server, records, reports).flush()).toBe(true)

  expect(server.refusals).toEqual([])
  expect(reports).toEqual([])
  expect(server.events.slice(0, stored.length)).toEqual(stored)
  expect(server.events[6]!.seq).toBe(7)
  expect(server.batches[server.events[6]!.batchIndex]).toEqual({ messages: [{ resync: 3 }] })
})

test('delivery records keep only well-formed positions, deduplicated, in-flight first', () => {
  const storage = pageStorage(() => null)
  storage.setItem(
    'forgeweb:replay-delivery',
    JSON.stringify([
      [MATCH, { acked: { seq: 2, batches: 1, responses: 1 }, pending: { seq: -1 } }],
      ['browser-other', { acked: { seq: 4, batches: 2, responses: 2 } }],
    ]),
  )
  const records = storedDeliveryRecords(storage)
  expect(storedBases(records.read(MATCH))).toEqual([{ seq: 2, batches: 1, responses: 1 }])
  expect(storedBases(records.read('browser-missing'))).toEqual([])
  const same = { seq: 4, batches: 2, responses: 2 }
  expect(storedBases({ acked: same, pending: { ...same } })).toEqual([same])
  storage.setItem('forgeweb:replay-delivery', '{not json')
  expect(records.read(MATCH)).toBeNull()
})
