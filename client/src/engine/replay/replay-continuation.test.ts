import { expect, test } from 'bun:test'
import { pageStorage } from '@shared/browser-storage'
import { BrowserReplayCollector } from './browser-replay-collector'
import { BrowserReplayStreamer, type ReplayClock } from './browser-replay-streamer'
import type { TranscriptEvent } from './gre-transcript'
import {
  inFlight,
  storedBases,
  storedDeliveryRecords,
  ZERO_BASE,
  type DeliveryRecords,
} from './replay-continuation'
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
    const refuse = (reason: string, status = 400) => {
      this.refusals.push(reason)
      return new Response(reason, { status })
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
    if (after > 0 && committed === 0) {
      return refuse('not stored', 409)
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

/**
 * The same match rebuilt after a reload or a recovery: the replay through `turns`, then its
 * resync, the handshake it sends and the full board that answers it.
 */
function rebuilt(turns: number) {
  const journal = collector()
  play(journal, 1, turns)
  journal.markResume()
  journal.outgoing(new Uint8Array([0]))
  journal.incoming([{ resync: turns }])
  return journal
}

/** The stored batch the first engine frames after `stored` events name. */
function continuedBatch(server: JournalServer, stored: number) {
  const frames = server.events.slice(stored).find((event) => event.direction === 'outbound')!
  return server.batches[frames.batchIndex]
}

/** The stored sequence numbers run 1, 2, 3, ... without a gap. */
function expectUnbroken(server: JournalServer) {
  expect(server.events.map((event) => event.seq)).toEqual(
    server.events.map((_, index) => index + 1),
  )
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
  expectUnbroken(server)
  // The rebuild's handshake answers the last stored batch, as the lost turn's answer would have.
  expect(server.events[stored.length]).toMatchObject({ direction: 'inbound', batchIndex: 2 })
  expect(continuedBatch(server, stored.length)).toEqual({ messages: [{ resync: 4 }] })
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
  expectUnbroken(server)
  expect(continuedBatch(server, stored.length)).toEqual({ messages: [{ resync: 3 }] })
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
  expect(continuedBatch(server, 6)).toEqual({ messages: [{ resync: 3 }] })
})

test('a journal stored without engine frames continues with batch indices inside it', async () => {
  const server = new JournalServer()
  const records = pageRecords()
  const reports: string[] = []
  // Only the opening handshake reached the server before the page went.
  const first = collector()
  first.outgoing(new Uint8Array([0]))
  expect(await streamer(first, server, records, reports).flush()).toBe(true)
  expect(server.batches).toHaveLength(0)

  const resumed = rebuilt(2)
  expect(await streamer(resumed, server, records, reports).flush()).toBe(true)

  expect(reports).toEqual([])
  expectUnbroken(server)
  expect(server.events[1]).toMatchObject({ direction: 'inbound', batchIndex: 0 })
  expect(server.batches).toEqual([{ messages: [{ resync: 2 }] }])
  expect(server.events.every((event) => event.batchIndex < server.batches.length)).toBe(true)
})

test('a rebuilt match uploads whole when the server acknowledged nothing', async () => {
  const server = new JournalServer()
  const records = pageRecords()
  const reports: string[] = []
  const first = collector()
  play(first, 1, 2)
  server.hold = true
  const lost = streamer(first, server, records, reports)
  const flushing = lost.flush('left')
  await Bun.sleep(0)
  lost.handOff()
  expect(await flushing).toBe(false)
  server.hold = false

  const resumed = rebuilt(2)
  expect(await streamer(resumed, server, records, reports).flush()).toBe(true)

  expect(server.refusals).toEqual(['not stored'])
  expect(reports).toEqual([])
  expect(server.events).toEqual(resumed.snapshot('test').events!)
  expect(server.batches).toHaveLength(3)
})

test('a guessed end stays a guess until the server acknowledges it', async () => {
  const server = new JournalServer()
  const records = pageRecords()
  const reports: string[] = []
  const first = collector()
  play(first, 1, 2)
  expect(await streamer(first, server, records, reports).flush()).toBe(true)
  const acked = records.read(MATCH)!.acked!
  // A request that never arrived, then a second page that goes before its own is answered.
  records.write(MATCH, { acked, pending: [{ seq: 9, batches: 5, responses: 4 }] })
  server.hold = true
  const second = streamer(rebuilt(2), server, records, reports)
  const flushing = second.flush()
  await Bun.sleep(0)
  second.handOff()
  expect(await flushing).toBe(false)
  server.hold = false
  expect(records.read(MATCH)!.acked).toEqual(acked)

  const third = rebuilt(2)
  play(third, 3, 3)
  expect(await streamer(third, server, records, reports).flush()).toBe(true)
  expect(reports).toEqual([])
  expect(server.refusals.every((reason) => reason === 'gap')).toBe(true)
  expectUnbroken(server)
  expect(server.batches.at(-1)).toEqual({ messages: [{ turn: 3 }] })
})

test('delivery records keep only well-formed positions, deduplicated, in flight first', () => {
  const storage = pageStorage(() => null)
  const one = { seq: 2, batches: 1, responses: 1 }
  const two = { seq: 4, batches: 2, responses: 2 }
  storage.setItem(
    'forgeweb:replay-delivery',
    JSON.stringify([
      [MATCH, { acked: one, pending: [{ seq: -1 }, two, one] }],
      ['browser-other', { pending: [two] }],
    ]),
  )
  const records = storedDeliveryRecords(storage)
  expect(storedBases(records.read(MATCH))).toEqual([two, one])
  // Nothing acknowledged: the whole journal is the last resort.
  expect(storedBases(records.read('browser-other'))).toEqual([two, ZERO_BASE])
  expect(storedBases(records.read('browser-missing'))).toEqual([])
  expect(inFlight({ acked: one, pending: [two] }, one)).toEqual({ acked: one, pending: [one, two] })
  for (let index = 0; index < 9; index++) {
    records.write(`browser-${index}`, { acked: one })
  }
  expect(records.read(MATCH)).toBeNull()
  expect(records.read('browser-8')).toEqual({ acked: one, pending: [] })
  storage.setItem('forgeweb:replay-delivery', '{not json')
  expect(records.read('browser-8')).toBeNull()
})

test('a resumed match places its AI cuts by the stored journal, not its own numbering', async () => {
  const sent: unknown[] = []
  const server = new JournalServer()
  const upload = server.upload
  server.upload = ((input, init) => {
    sent.push(JSON.parse(String(init?.body)).context.aiCutsAt)
    return upload(input, init)
  }) as typeof fetch
  const records = pageRecords()
  const first = collector()
  play(first, 1, 4)
  first.aiCut(7)
  await streamer(first, server, records, []).flush()
  // The replay stops after turn 2 and carries the cut over; the next one is the match's own.
  const second = collector()
  play(second, 1, 2)
  second.continueAiCuts([7])
  second.markResume()
  second.outgoing(new Uint8Array([0]))
  second.incoming([{ resync: 2 }])
  second.aiCut(9)
  await streamer(second, server, records, []).flush()
  expect(sent).toEqual([[8], [8, 10]])
  expect(server.refusals).toEqual([])
})
