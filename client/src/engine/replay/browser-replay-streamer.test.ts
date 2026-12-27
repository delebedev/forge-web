import { afterEach, beforeEach, expect, mock, spyOn, test } from 'bun:test'
import { REPLAY_PREFIX_MISSING, REPLAY_RESTART } from '@contract/replay-delivery'
import { DEVICE_ID_HEADER, deviceId } from '@shared/device-id'
import * as reporting from '@shared/observability/reporting'
import { listCourses } from '@shared/api/course-records'
import { BrowserReplayCollector } from './browser-replay-collector'
import { BrowserReplayStreamer, type ReplayClock } from './browser-replay-streamer'
import { RetiredReplayDeliveries, retiredReplayDeliveries } from './retired-replay-deliveries'
import { authStore } from '@shared/auth/auth'

let retired: RetiredReplayDeliveries
let reportFailure: ReturnType<typeof mock<typeof reporting.reportDiagnostic>>
const owned: BrowserReplayStreamer[] = []
const flushing = new Set<Promise<boolean>>()

beforeEach(() => {
  reportFailure = mock<typeof reporting.reportDiagnostic>(() => {})
  retired = new RetiredReplayDeliveries()
})

afterEach(async () => {
  for (const streamer of owned.splice(0)) {
    streamer.abandon()
  }
  await drainDeliveries()
  expect(retired.diagnostics().matches).toBe(0)
})

async function drainDeliveries() {
  while (flushing.size) {
    await Promise.all([...flushing])
  }
}

function createStreamer(
  ...[journal, matchId, upload, onChange, time]: ConstructorParameters<typeof BrowserReplayStreamer>
) {
  const streamer = new BrowserReplayStreamer(
    journal,
    matchId,
    upload,
    onChange,
    time,
    retired,
    reportFailure,
  )
  const flush = streamer.flush.bind(streamer)
  streamer.flush = (...args) => {
    const pending = flush(...args)
    flushing.add(pending)
    void pending.finally(() => flushing.delete(pending))
    return pending
  }
  owned.push(streamer)
  return streamer
}

class Clock implements ReplayClock {
  timestamp = Date.parse('2026-10-19T12:00:00Z')
  private id = 0
  readonly tasks = new Map<ReturnType<typeof setTimeout>, { at: number; callback: () => void }>()
  now = () => this.timestamp
  random = () => 0
  schedule = (callback: () => void, delay: number) => {
    const id = ++this.id as unknown as ReturnType<typeof setTimeout>
    this.tasks.set(id, { at: this.timestamp + delay, callback })
    return id
  }
  cancel = (id: ReturnType<typeof setTimeout>) => {
    this.tasks.delete(id)
  }
  async advance(ms: number) {
    this.timestamp += ms
    for (const [id, task] of [...this.tasks]) {
      if (task.at <= this.timestamp) {
        this.tasks.delete(id)
        task.callback()
      }
    }
    await Bun.sleep(0)
  }
}

function collector(matchId = 'browser-test') {
  return new BrowserReplayCollector({
    execution: 'browser',
    matchId,
    attemptId: 'test-attempt',
    gameType: 'constructed',
  })
}

function ack(options: RequestInit) {
  const body = JSON.parse(String(options.body))
  return new Response(
    String(
      body.events.at(-1)?.seq ??
        Number((options.headers as Record<string, string>)['X-Replay-After-Seq']),
    ),
  )
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: Error) => void
  const promise = new Promise<T>((yes, no) => {
    resolve = yes
    reject = no
  })
  return { promise, resolve, reject }
}

test('committed-but-response-lost retries the exact body before later observations and metadata', async () => {
  const journal = collector()
  const time = new Clock()
  journal.incoming([{ type: 1 }])
  const sent: { after: string; body: string }[] = []
  const streamer = createStreamer(
    journal,
    'browser-test',
    async function (this: unknown, _url, options) {
      expect(this).toBe(globalThis)
      expect((options!.headers as Record<string, string>)[DEVICE_ID_HEADER]).toBe(deviceId())
      sent.push({
        after: (options!.headers as Record<string, string>)['X-Replay-After-Seq']!,
        body: String(options!.body),
      })
      if (sent.length === 1) {
        throw new Error('response lost after server commit')
      }
      return ack(options!)
    } as typeof fetch,
    undefined,
    time,
  )
  expect(await streamer.flush()).toBe(false)
  journal.outgoing(Uint8Array.of(1))
  journal.metadata([{ grpId: 7, name: 'Synthetic' }] as Parameters<typeof journal.metadata>[0])
  expect(await streamer.flush('feedback', 'report-1')).toBe(false)
  expect(sent).toHaveLength(1)
  await time.advance(10_000)
  expect(sent[1]).toEqual(sent[0])
  expect(sent[2]!.after).toBe('1')
  expect(JSON.parse(sent[2]!.body)).toMatchObject({
    events: [{ seq: 2 }],
    cards: { '7': { grpId: 7 } },
    status: { reason: 'feedback', reportId: 'report-1' },
  })
  expect(streamer.diagnostics()).toEqual({ replay_state: 'acknowledged', replay_ack_seq: 2 })
  streamer.finish('left')
  await Bun.sleep(0)
  expect(time.tasks.size).toBe(0)
})

const missingPrefix = () =>
  new Response(null, { status: 400, headers: { [REPLAY_PREFIX_MISSING]: '1' } })

test('a refill retries the same chunk and only completes after the whole prefix', async () => {
  const journal = collector()
  const time = new Clock()
  const sent: { after: string | null; restart: string | null; body: string }[] = []
  const streamer = createStreamer(
    journal,
    'browser-test',
    (async (_url, options) => {
      const headers = new Headers(options!.headers)
      sent.push({
        after: headers.get('X-Replay-After-Seq'),
        restart: headers.get(REPLAY_RESTART),
        body: String(options!.body),
      })
      if (sent.length === 2) {
        return missingPrefix()
      }
      if (sent.length === 3) {
        throw new TypeError('refill acknowledgement lost')
      }
      return ack(options!)
    }) as typeof fetch,
    undefined,
    time,
  )
  journal.incoming([{ value: 'a'.repeat(1_600_000) }])
  expect(await streamer.flush()).toBe(true)
  journal.incoming([{ value: 'b'.repeat(1_600_000) }])
  journal.incoming([{ value: 'c'.repeat(1_600_000) }])
  expect(await streamer.flush('completed')).toBe(false)
  expect(sent.map(({ after }) => after)).toEqual(['0', '1', '0'])
  expect(await streamer.flush('completed')).toBe(false)
  expect(sent).toHaveLength(3)
  await time.advance(10_000)

  const [first, retry, final] = sent.slice(2)
  expect(retry).toEqual(first!)
  expect(first!.restart).toEndWith(':more')
  expect(JSON.parse(first!.body)).toMatchObject({
    events: [{ seq: 1 }, { seq: 2 }],
    status: { complete: false, reason: 'streaming' },
  })
  expect(final!.after).toBe('2')
  expect(final!.restart).toBe(first!.restart!.replace(/:more$/, ':final'))
  expect(JSON.parse(final!.body)).toMatchObject({
    events: [{ seq: 3 }],
    status: { complete: true, reason: 'completed' },
  })
  expect(streamer.diagnostics().replay_ack_seq).toBe(3)
  expect(reportFailure).not.toHaveBeenCalled()
})

test('a second missing prefix ends delivery instead of starting another refill', async () => {
  const journal = collector()
  const sent: (string | null)[] = []
  const streamer = createStreamer(journal, 'browser-test', (async (_url, options) => {
    sent.push(new Headers(options!.headers).get('X-Replay-After-Seq'))
    return sent.length === 2 || sent.length === 4 ? missingPrefix() : ack(options!)
  }) as typeof fetch)
  journal.incoming([{ turn: 1 }])
  expect(await streamer.flush()).toBe(true)
  journal.incoming([{ turn: 2 }])
  expect(await streamer.flush()).toBe(true)
  journal.incoming([{ turn: 3 }])
  expect(await streamer.flush('completed')).toBe(false)
  expect(await streamer.flush('completed')).toBe(false)
  expect(sent).toEqual(['0', '1', '0', '2'])
  expect(reportFailure).toHaveBeenCalledTimes(1)
})

for (const status of [429, 503]) {
  for (const date of [false, true]) {
    test(`${status} honors ${date ? 'HTTP date' : 'seconds'} Retry-After and recovers a prolonged backlog`, async () => {
      const journal = collector()
      const time = new Clock()
      const sent: RequestInit[] = []
      let available = false
      const report = reportFailure
      const streamer = createStreamer(
        journal,
        'browser-test',
        (async (_url, options) => {
          sent.push(options!)
          return available
            ? ack(options!)
            : new Response(null, {
                status,
                headers: {
                  'Retry-After': date ? new Date(time.now() + 60_000).toUTCString() : '60',
                },
              })
        }) as typeof fetch,
        undefined,
        time,
      )
      try {
        journal.incoming([{ type: 1 }])
        expect(await streamer.flush()).toBe(false)
        for (let index = 0; index < 6; index++) {
          journal.incoming([{ type: 2, payload: 'x'.repeat(1_000_000) }])
        }
        expect(await streamer.flush('feedback', 'report-1')).toBe(false)
        await time.advance(59_999)
        expect(sent).toHaveLength(1)
        available = true
        await time.advance(1)
        expect(String(sent[1]!.body)).toBe(String(sent[0]!.body))
        expect(sent.length).toBeGreaterThan(3)
        expect(
          sent.every(
            (request) => new TextEncoder().encode(String(request.body)).length <= 4 * 1024 * 1024,
          ),
        ).toBe(true)
        const accepted = sent.slice(1).flatMap((request) => JSON.parse(String(request.body)).events)
        expect(accepted.map((event: { seq: number }) => event.seq)).toEqual([1, 2, 3, 4, 5, 6, 7])
        expect(streamer.diagnostics()).toEqual({ replay_state: 'acknowledged', replay_ack_seq: 7 })
        // A refusal that a later retry recovers is not a lost delivery.
        expect(report).not.toHaveBeenCalled()
        available = false
        journal.incoming([{ type: 3 }])
        await streamer.flush()
        available = true
        await time.advance(60_000)
        expect(streamer.diagnostics().replay_ack_seq).toBe(8)
        expect(report).not.toHaveBeenCalled()
      } finally {
        streamer.finish('left')
        await drainDeliveries()
        expect(retired.diagnostics().matches).toBe(0)
      }
    })
  }
}

test('unrelated response decoding cannot consume a streamer diagnostic budget', async () => {
  const report = reportFailure
  const normalReport = spyOn(reporting, 'reportDiagnostic').mockImplementation(() => {})
  const body = deferred<unknown>()
  const reading = deferred<void>()
  const failure = new SyntaxError('synthetic course JSON failure')
  const response = new Response(null, {
    headers: { 'X-Backend-Release': '123abcd' },
  })
  const parse = spyOn(response, 'json').mockImplementation(() => {
    reading.resolve()
    return body.promise
  })
  const request = spyOn(globalThis, 'fetch').mockResolvedValue(response)
  authStore.setAuthenticated({ id: 'player-1', name: 'Test Player' })
  const metadata = listCourses().catch((error: unknown) => error)
  const journal = collector('reporter-isolation')
  journal.incoming([{ type: 1 }])
  const time = new Clock()
  const streamer = createStreamer(
    journal,
    'reporter-isolation',
    (async (_input: RequestInfo | URL) => new Response(null, { status: 400 })) as typeof fetch,
    undefined,
    time,
  )
  try {
    await reading.promise
    expect(await streamer.flush()).toBe(false)
    expect(report).toHaveBeenCalledTimes(1)
    body.reject(failure)
    expect(await metadata).toBe(failure)
    expect(normalReport).toHaveBeenCalledWith(undefined, 'API response decoding failed', {
      failure_category: 'api-response',
      failure_phase: 'json',
      api_operation: 'GET /api/course-records',
      http_status: 200,
      backend_release: '123abcd',
    })
    expect(report).toHaveBeenCalledTimes(1)
    expect(report.mock.calls[0]).toEqual([
      undefined,
      'Browser replay delivery failed',
      {
        failure_category: 'replay-delivery',
        execution: 'browser',
        match_id: 'reporter-isolation',
        replay_ack_seq: 0,
        replay_failure: 'http',
        replay_http_status: 400,
      },
    ])
  } finally {
    authStore.clear()
    body.reject(failure)
    await metadata
    streamer.abandon()
    await drainDeliveries()
    parse.mockRestore()
    request.mockRestore()
    normalReport.mockRestore()
  }
})

test('the default streamer reporter retains the normal diagnostic arguments', async () => {
  const normalReport = spyOn(reporting, 'reportDiagnostic').mockImplementation(() => {})
  const time = new Clock()
  const journal = collector('default-reporter')
  journal.incoming([{ type: 1 }])
  const streamer = new BrowserReplayStreamer(
    journal,
    'default-reporter',
    (async (_input: RequestInfo | URL) => new Response(null, { status: 400 })) as typeof fetch,
    undefined,
    time,
    retired,
  )
  owned.push(streamer)
  try {
    expect(await streamer.flush()).toBe(false)
    expect(normalReport).toHaveBeenCalledWith(undefined, 'Browser replay delivery failed', {
      failure_category: 'replay-delivery',
      execution: 'browser',
      match_id: 'default-reporter',
      replay_ack_seq: 0,
      replay_failure: 'http',
      replay_http_status: 400,
    })
  } finally {
    streamer.abandon()
    normalReport.mockRestore()
  }
})

for (const value of ['', 'not-an-ack', '-1', '0', '2', '9007199254740993']) {
  test(`invalid acknowledgement ${JSON.stringify(value)} never advances the prefix`, async () => {
    const journal = collector()
    journal.incoming([{ type: 1 }])
    const time = new Clock()
    let valid = false
    const sent: string[] = []
    const streamer = createStreamer(
      journal,
      'browser-test',
      (async (_url, options) => {
        sent.push(String(options!.body))
        return valid ? ack(options!) : new Response(value)
      }) as typeof fetch,
      undefined,
      time,
    )
    expect(await streamer.flush()).toBe(false)
    expect(streamer.diagnostics()).toMatchObject({
      replay_ack_seq: 0,
      replay_failure: 'acknowledgement',
    })
    valid = true
    await time.advance(10_000)
    expect(sent[1]).toBe(sent[0])
    expect(streamer.diagnostics().replay_ack_seq).toBe(1)
    streamer.finish('left')
  })
}

test('busy calls coalesce feedback and completion without awaiting diagnostic I/O', async () => {
  const journal = collector()
  journal.incoming([{ type: 1 }])
  const first = deferred<Response>()
  const time = new Clock()
  const sent: RequestInit[] = []
  const streamer = createStreamer(
    journal,
    'browser-test',
    (async (_url, options) => {
      sent.push(options!)
      return sent.length === 1 ? first.promise : ack(options!)
    }) as typeof fetch,
    undefined,
    time,
  )
  const pending = streamer.flush('feedback', 'report-1')
  journal.incoming([{ type: 2 }])
  expect(await streamer.flush()).toBe(false)
  expect(streamer.diagnostics()).toEqual({ replay_state: 'uploading', replay_ack_seq: 0 })
  streamer.finish('completed')
  expect(sent).toHaveLength(1)
  first.resolve(ack(sent[0]!))
  expect(await pending).toBe(true)
  expect(sent.map((request) => JSON.parse(String(request.body)).status)).toEqual([
    { reason: 'feedback', complete: false, truncated: false, reportId: 'report-1' },
    { reason: 'completed', complete: true, truncated: false, reportId: 'report-1' },
  ])
  expect(streamer.diagnostics().replay_ack_seq).toBe(2)
  expect(time.tasks.size).toBe(0)
})

test('retired matches retry transient final delivery independently, without notifying a replacement', async () => {
  const journal = collector('old-match')
  journal.incoming([{ type: 1 }])
  const time = new Clock()
  let available = false
  const sent: string[] = []
  let notifications = 0
  const streamer = createStreamer(
    journal,
    'old-match',
    (async (url, options) => {
      sent.push(String(url))
      return available
        ? ack(options!)
        : new Response(null, { status: 503, headers: { 'Retry-After': '10' } })
    }) as typeof fetch,
    () => {
      notifications++
    },
    time,
  )
  streamer.finish('completed')
  await Bun.sleep(0)
  expect(streamer.diagnostics().replay_ack_seq).toBe(0)
  const replacement = createStreamer(
    collector('new-match'),
    'new-match',
    (async () => new Response('0')) as unknown as typeof fetch,
    undefined,
    time,
  )
  available = true
  await time.advance(10_000)
  expect(sent).toHaveLength(2)
  expect(sent.every((url) => url.includes('old-match'))).toBe(true)
  expect(notifications).toBe(0)
  expect(streamer.diagnostics().replay_ack_seq).toBe(1)
  replacement.finish('left')
})

test('final retries expire, obey long guidance, and do not leave an unbounded timer owner', async () => {
  const time = new Clock()
  let calls = 0
  const streamer = createStreamer(
    collector(),
    'browser-test',
    (async (_input: RequestInfo | URL) => {
      calls++
      return new Response(null, { status: 429, headers: { 'Retry-After': '3600' } })
    }) as typeof fetch,
    undefined,
    time,
  )
  streamer.finish('completed')
  await Bun.sleep(0)
  expect(calls).toBe(1)
  expect(time.tasks.size).toBe(1)
  await time.advance(3_600_000)
  expect(time.tasks.size).toBe(0)
  expect(await streamer.flush('feedback')).toBe(false)
  expect(calls).toBe(1)
})

test('a late acknowledgement cannot start more terminal backlog requests past the lifetime', async () => {
  const time = new Clock()
  const journal = collector()
  for (let index = 0; index < 2; index++) {
    journal.incoming([{ type: 1, payload: 'x'.repeat(2_200_000) }])
  }
  let calls = 0
  const streamer = createStreamer(
    journal,
    'browser-test',
    (async (_url, options) => {
      calls++
      time.timestamp += 1_800_001
      return ack(options!)
    }) as typeof fetch,
    undefined,
    time,
  )
  streamer.finish('completed')
  await Bun.sleep(0)
  expect(calls).toBe(1)
  expect(streamer.diagnostics()).toMatchObject({ replay_ack_seq: 1, replay_failure: 'expired' })
  expect(journal.snapshot('feedback').events).toHaveLength(2)
  expect(time.tasks.size).toBe(0)
})

test('retry jitter spreads a synchronized cohort without violating the server minimum', async () => {
  const time = new Clock()
  time.random = () => 0.5
  let calls = 0
  const journal = collector()
  journal.incoming([{ type: 1 }])
  const streamer = createStreamer(
    journal,
    'browser-test',
    (async (_input: RequestInfo | URL) => {
      calls++
      return new Response(null, { status: 429, headers: { 'Retry-After': '60' } })
    }) as typeof fetch,
    undefined,
    time,
  )
  expect(await streamer.flush()).toBe(false)
  await time.advance(60_000)
  expect(calls).toBe(1)
  await time.advance(999)
  expect(calls).toBe(1)
  await time.advance(1)
  expect(calls).toBe(2)
  streamer.finish('left')
})

test('transient backoff grows between failures and resets after acknowledgement', async () => {
  const journal = collector()
  journal.incoming([{ type: 1 }])
  const time = new Clock()
  let available = false
  let calls = 0
  const streamer = createStreamer(
    journal,
    'browser-test',
    (async (_url, options) => {
      calls++
      return available
        ? ack(options!)
        : new Response(null, { status: 503, headers: { 'Retry-After': '1' } })
    }) as typeof fetch,
    undefined,
    time,
  )
  expect(await streamer.flush()).toBe(false)
  await time.advance(10_000)
  expect(calls).toBe(2)
  await time.advance(19_999)
  expect(calls).toBe(2)
  available = true
  await time.advance(1)
  expect(streamer.diagnostics().replay_ack_seq).toBe(1)
  available = false
  journal.incoming([{ type: 2 }])
  expect(await streamer.flush()).toBe(false)
  available = true
  await time.advance(10_000)
  expect(streamer.diagnostics().replay_ack_seq).toBe(2)
  streamer.finish('left')
})

test('the response body must complete before its numeric acknowledgement is trusted', async () => {
  const journal = collector()
  journal.incoming([{ type: 1 }])
  const time = new Clock()
  let complete!: () => void
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      complete = () => {
        controller.enqueue(new TextEncoder().encode('1'))
        controller.close()
      }
    },
  })
  const streamer = createStreamer(
    journal,
    'browser-test',
    (async (_input: RequestInfo | URL) => new Response(body)) as typeof fetch,
    undefined,
    time,
  )
  const pending = streamer.flush()
  await Bun.sleep(0)
  expect(streamer.diagnostics()).toEqual({ replay_state: 'uploading', replay_ack_seq: 0 })
  expect(await streamer.flush()).toBe(false)
  complete()
  expect(await pending).toBe(true)
  expect(streamer.diagnostics().replay_ack_seq).toBe(1)
  // No pending final marker is needed for this transport-only probe.
  streamer.finish('streaming')
})

test('permanent 413 fails once and retains evidence instead of retrying unchanged requests', async () => {
  const journal = collector()
  journal.incoming([{ type: 1 }])
  const time = new Clock()
  let calls = 0
  const streamer = createStreamer(
    journal,
    'browser-test',
    (async (_input: RequestInfo | URL) => {
      calls++
      return new Response(null, { status: 413 })
    }) as typeof fetch,
    undefined,
    time,
  )
  expect(await streamer.flush()).toBe(false)
  expect(streamer.diagnostics()).toMatchObject({ replay_ack_seq: 0, replay_http_status: 413 })
  await time.advance(60_000)
  expect(await streamer.flush('feedback')).toBe(false)
  expect(calls).toBe(1)
  expect(time.tasks.size).toBe(0)
  expect(journal.snapshot('feedback').events).toHaveLength(1)
})

test('an indivisible oversized event exposes a payload failure without diagnostic I/O', async () => {
  const journal = collector()
  journal.incoming([{ type: 1, payload: 'x'.repeat(4 * 1024 * 1024) }])
  const time = new Clock()
  let calls = 0
  const streamer = createStreamer(
    journal,
    'browser-test',
    (async (_input: RequestInfo | URL) => {
      calls++
      return new Response('1')
    }) as typeof fetch,
    undefined,
    time,
  )
  expect(await streamer.flush('feedback')).toBe(false)
  expect(streamer.diagnostics()).toMatchObject({
    replay_state: 'failed',
    replay_ack_seq: 0,
    replay_failure: 'payload',
  })
  expect(calls).toBe(0)
  expect(time.tasks.size).toBe(0)
  expect(journal.snapshot('feedback').events).toHaveLength(1)
})

test('response-body failure retries the immutable request and never leaks exception text', async () => {
  const journal = collector()
  journal.incoming([{ type: 1 }])
  const time = new Clock()
  const report = reportFailure
  let calls = 0
  const streamer = createStreamer(
    journal,
    'browser-test',
    (async (_url, options) => {
      calls++
      if (calls > 1) {
        return ack(options!)
      }
      return new Response(
        new ReadableStream({
          start(controller) {
            controller.error(new Error('private URL'))
          },
        }),
      )
    }) as typeof fetch,
    undefined,
    time,
  )
  try {
    expect(await streamer.flush()).toBe(false)
    expect(streamer.diagnostics()).toMatchObject({ replay_ack_seq: 0, replay_failure: 'network' })
    expect(JSON.stringify(report.mock.calls)).not.toContain('private URL')
    await time.advance(10_000)
    expect(streamer.diagnostics().replay_ack_seq).toBe(1)
    expect(report).not.toHaveBeenCalled()
  } finally {
    streamer.finish('left')
    await drainDeliveries()
  }
})

test('collection and subscriber failures cannot escape into gameplay or start retry storms', async () => {
  const journal = collector()
  const time = new Clock()
  const chunk = spyOn(journal, 'chunk').mockImplementation(() => {
    throw new Error('private card')
  })
  const report = reportFailure
  const streamer = createStreamer(
    journal,
    'browser-test',
    undefined,
    () => {
      throw new Error('subscriber')
    },
    time,
  )
  try {
    expect(await streamer.flush()).toBe(false)
    expect(streamer.diagnostics()).toMatchObject({ replay_failure: 'collection' })
    expect(time.tasks.size).toBe(0)
    expect(JSON.stringify(report.mock.calls)).not.toContain('private card')
  } finally {
    streamer.finish('left')
    await drainDeliveries()
    chunk.mockRestore()
  }
})

test('a flush yields ownership after eight chunks and resumes the remaining prefix', async () => {
  const journal = collector()
  for (let index = 0; index < 9; index++) {
    journal.incoming([{ type: 1, payload: 'x'.repeat(2_200_000) }])
  }
  const time = new Clock()
  const sent: RequestInit[] = []
  const streamer = createStreamer(
    journal,
    'browser-test',
    (async (_url, options) => {
      sent.push(options!)
      return ack(options!)
    }) as typeof fetch,
    undefined,
    time,
  )
  expect(await streamer.flush('completed', 'report-test')).toBe(true)
  expect(sent).toHaveLength(8)
  expect(streamer.diagnostics().replay_ack_seq).toBe(8)
  expect(sent.every((request) => !JSON.parse(String(request.body)).status.complete)).toBe(true)
  await time.advance(0)
  expect(sent).toHaveLength(9)
  expect(streamer.diagnostics().replay_ack_seq).toBe(9)
  expect(JSON.parse(String(sent[8]!.body)).status).toMatchObject({
    complete: true,
    reportId: 'report-test',
  })
  streamer.finish('completed')
})

test('observations that arrive during an upload wait for the next flush interval', async () => {
  const journal = collector()
  journal.incoming([{ type: 1 }])
  const time = new Clock()
  const sent: RequestInit[] = []
  const streamer = createStreamer(
    journal,
    'browser-test',
    (async (_url, options) => {
      sent.push(options!)
      // A busy game keeps producing observations faster than each round trip.
      journal.incoming([{ type: 1 }])
      return ack(options!)
    }) as typeof fetch,
    undefined,
    time,
  )
  expect(await streamer.flush()).toBe(true)
  await time.advance(0)
  expect(sent).toHaveLength(1)
  await time.advance(9_999)
  expect(sent).toHaveLength(1)
  await time.advance(1)
  expect(sent).toHaveLength(2)
  expect(JSON.parse(String(sent[1]!.body)).events).toEqual([expect.objectContaining({ seq: 2 })])
  streamer.finish('left')
})

test('a status change during an upload is delivered without waiting for the interval', async () => {
  const journal = collector()
  journal.incoming([{ type: 1 }])
  const time = new Clock()
  const sent: RequestInit[] = []
  const response = deferred<Response>()
  const streamer = createStreamer(
    journal,
    'browser-test',
    (async (_url, options) => {
      sent.push(options!)
      return sent.length === 1 ? response.promise : ack(options!)
    }) as typeof fetch,
    undefined,
    time,
  )
  const first = streamer.flush()
  await Bun.sleep(0)
  expect(await streamer.flush('feedback', 'report-1')).toBe(false)
  response.resolve(ack(sent[0]!))
  expect(await first).toBe(true)
  expect(sent).toHaveLength(2)
  expect(JSON.parse(String(sent[1]!.body)).status).toMatchObject({ reportId: 'report-1' })
  streamer.finish('left')
})

test('fixture retirement evicts only its own deliveries, not the tab owner', async () => {
  const tabBefore = retiredReplayDeliveries.diagnostics()
  const time = new Clock()
  for (let index = 0; index < 3; index++) {
    const matchId = `fixture-retirement-${index}`
    const streamer = createStreamer(
      collector(matchId),
      matchId,
      (async (_input: RequestInfo | URL) => new Response(null, { status: 503 })) as typeof fetch,
      undefined,
      time,
    )
    streamer.finish('left')
  }
  await drainDeliveries()
  expect(retired.diagnostics()).toMatchObject({ matches: 2, abandoned: 1 })
  expect(retiredReplayDeliveries.diagnostics()).toEqual(tabBefore)
  for (const streamer of owned) {
    streamer.abandon()
  }
  await drainDeliveries()
  expect(time.tasks.size).toBe(0)
  expect(retired.diagnostics().matches).toBe(0)
  expect(retiredReplayDeliveries.diagnostics()).toEqual(tabBefore)
})

function finalDelivery(matchId: string, time: Clock, upload: () => Promise<Response>) {
  const journal = collector(matchId)
  journal.incoming([{ type: 1 }])
  const streamer = createStreamer(
    journal,
    matchId,
    upload as unknown as typeof fetch,
    undefined,
    time,
  )
  streamer.finish('completed')
  return streamer
}

test('a final delivery lost only to the network expires without a report', async () => {
  const time = new Clock()
  const streamer = finalDelivery('offline-match', time, async () => {
    throw new TypeError('Failed to fetch')
  })
  await time.advance(30 * 60_000 + 1)
  await drainDeliveries()
  expect(streamer.diagnostics()).toMatchObject({
    replay_state: 'failed',
    replay_failure: 'expired',
  })
  expect(retired.diagnostics()).toMatchObject({ matches: 0, expired: 1 })
  expect(reportFailure).not.toHaveBeenCalled()
})

test('a final delivery that ends on a server error reports its cause once', async () => {
  const time = new Clock()
  let calls = 0
  const streamer = finalDelivery('outage-match', time, async () => {
    calls++
    return new Response(null, { status: 503 })
  })
  await drainDeliveries()
  expect(reportFailure).not.toHaveBeenCalled()
  for (let elapsed = 0; elapsed <= 30 * 60_000; elapsed += 60_000) {
    await time.advance(60_000)
  }
  await drainDeliveries()
  expect(calls).toBeGreaterThan(2)
  expect(streamer.diagnostics()).toMatchObject({ replay_failure: 'expired' })
  expect(reportFailure.mock.calls).toEqual([
    [
      undefined,
      'Browser replay delivery failed',
      {
        failure_category: 'replay-delivery',
        execution: 'browser',
        match_id: 'outage-match',
        replay_ack_seq: 0,
        replay_failure: 'http',
        replay_http_status: 503,
      },
    ],
  ])
})

test('one page reports each lost delivery kind once, not once per match', async () => {
  const time = new Clock()
  const refused = async () => new Response(null, { status: 400 })
  finalDelivery('first-match', time, refused)
  finalDelivery('second-match', time, refused)
  await drainDeliveries()
  expect(reportFailure).toHaveBeenCalledTimes(1)
  expect(reportFailure.mock.calls[0]![2]).toMatchObject({ match_id: 'first-match' })
  const oversized = collector('third-match')
  oversized.incoming([{ type: 1, payload: 'x'.repeat(4 * 1024 * 1024) }])
  expect(
    await createStreamer(oversized, 'third-match', refused as unknown as typeof fetch).flush(),
  ).toBe(false)
  expect(reportFailure).toHaveBeenCalledTimes(2)
  expect(reportFailure.mock.calls[1]![2]).toMatchObject({ replay_failure: 'payload' })
})

test('a journal the server retired is an expected refusal, not a report', async () => {
  const time = new Clock()
  const streamer = finalDelivery(
    'retired-journal',
    time,
    async () => new Response(null, { status: 409 }),
  )
  await drainDeliveries()
  expect(streamer.diagnostics()).toMatchObject({ replay_failure: 'http', replay_http_status: 409 })
  expect(reportFailure).not.toHaveBeenCalled()
})

test('retiring a journal lost to the network is counted but not reported', async () => {
  const time = new Clock()
  for (const matchId of ['first-match', 'second-match', 'third-match']) {
    finalDelivery(matchId, time, async () => {
      throw new TypeError('Failed to fetch')
    })
    await drainDeliveries()
  }
  expect(retired.diagnostics()).toMatchObject({ matches: 2, abandoned: 1 })
  expect(reportFailure).not.toHaveBeenCalled()
})

test('retiring a journal whose last attempt hit a server error reports that cause', async () => {
  const time = new Clock()
  for (const matchId of ['first-match', 'second-match', 'third-match']) {
    finalDelivery(matchId, time, async () => new Response(null, { status: 503 }))
    await drainDeliveries()
  }
  expect(retired.diagnostics()).toMatchObject({ matches: 2, abandoned: 1 })
  expect(reportFailure).toHaveBeenCalledTimes(1)
  expect(reportFailure.mock.calls[0]![2]).toMatchObject({
    match_id: 'first-match',
    replay_failure: 'http',
    replay_http_status: 503,
  })
})
