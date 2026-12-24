import { describe, expect, it, jest } from 'bun:test'
import { encodeMessage } from '@engine/wire/gre-proto'
import type { GreFrameBatch, GreFrameSink } from '../runtime/gre-frame-source'
import { BrowserMatchSource, type BrowserEngineEvent } from './browser-match-source'
import { BrowserDiagnostics } from './browser-diagnostics'
import { BrowserCommandTracker } from './browser-command-tracker'
import {
  BrowserDeckRejected,
  BrowserEngine,
  BrowserEngineFailure,
  type BrowserMatch,
} from './browser-engine'
import type { BrowserRelease } from './browser-release'
import { ENGINE_RUNTIME, startStage } from './browser-runtime'
import { sanitizeBrowserFailureSnapshot } from '@shared/observability/browser-failure-snapshot'

type WorkerCommand = { type: string; id?: number; [key: string]: unknown }

class FakeWorker {
  onmessage: ((event: MessageEvent<BrowserEngineEvent>) => void) | null = null
  onerror: ((event: ErrorEvent) => void) | null = null
  onmessageerror: (() => void) | null = null
  commands: WorkerCommand[] = []
  terminated = false
  respond = true
  holdSends = false
  holdStarts = false
  failNextStart = false
  rejectNextStart: Record<string, unknown> | null = null
  failNextClose = false
  failNextInitialize = false
  initializeFailure: Record<string, unknown> = {}
  respondDiagnostic = true
  diagnosticRequests = 0
  respondHeartbeat = true
  throwHeartbeat = false
  emitCommandStart = true
  heartbeatResponseAfter: number | null = null
  heartbeats = 0
  private matches = 0

  postMessage(command: WorkerCommand): void {
    if (command.type === 'failure-diagnostic') {
      this.diagnosticRequests += 1
      if (!this.respondDiagnostic) {
        return
      }
      queueMicrotask(() =>
        this.emit({
          event: 'failure-diagnostic',
          data: {
            runtime: 'available',
            heapUsed: 123,
            receivePhase: 'CoordinatorWait',
            phaseElapsedMs: 100,
          },
          at: 0,
        }),
      )
      return
    }
    if (command.type === 'heartbeat') {
      this.heartbeats += 1
      if (this.throwHeartbeat) {
        throw new Error('heartbeat post failed')
      }
      if (
        this.respondHeartbeat ||
        (this.heartbeatResponseAfter != null && this.heartbeats >= this.heartbeatResponseAfter)
      ) {
        queueMicrotask(() =>
          this.emit({ event: 'heartbeat', data: { nonce: command['nonce'] }, at: 0 }),
        )
      }
      return
    }
    this.commands.push(command)
    if (command.id == null) {
      return
    }
    queueMicrotask(() => {
      if (this.emitCommandStart) {
        this.emit({
          event: 'command-start',
          data: { id: command.id, type: command.type, queueDurationMs: 0 },
          at: 0,
        })
      }
      if (
        !this.respond ||
        (command.type === 'send' && this.holdSends) ||
        (command.type === 'start' && this.holdStarts)
      ) {
        return
      }
      if (command.type === 'initialize' && this.failNextInitialize) {
        this.failNextInitialize = false
        this.emit({
          event: 'reply',
          data: { id: command.id, error: 'catalog unavailable', ...this.initializeFailure },
          at: 0,
        })
        return
      }
      if (command.type === 'start' && this.failNextStart) {
        this.failNextStart = false
        this.emit({ event: 'reply', data: { id: command.id, error: 'launch failed' }, at: 0 })
        return
      }
      if (command.type === 'start' && this.rejectNextStart) {
        const deckRejected = this.rejectNextStart
        this.rejectNextStart = null
        this.emit({ event: 'reply', data: { id: command.id, result: { deckRejected } }, at: 0 })
        return
      }
      if (command.type === 'close' && this.failNextClose) {
        this.failNextClose = false
        this.emit({ event: 'reply', data: { id: command.id, error: 'close failed' }, at: 0 })
        return
      }
      const result =
        command.type === 'start'
          ? { matchId: String(command['matchId'] ?? `match-${++this.matches}`) }
          : undefined
      this.emit({ event: 'reply', data: { id: command.id, result }, at: 0 })
    })
  }

  terminate(): void {
    this.terminated = true
  }

  emit(event: BrowserEngineEvent): void {
    this.onmessage?.({ data: event } as MessageEvent<BrowserEngineEvent>)
  }
}

class SerializedWorker {
  onmessage: ((event: MessageEvent<BrowserEngineEvent>) => void) | null = null
  onerror: ((event: ErrorEvent) => void) | null = null
  onmessageerror: (() => void) | null = null
  commands: WorkerCommand[] = []
  terminated = false
  blockSend = false
  heartbeats = 0
  startedTypes: string[] = []
  private queue = Promise.resolve()
  private matches = 0

  postMessage(command: WorkerCommand): void {
    if (command.type === 'failure-diagnostic') {
      queueMicrotask(() =>
        this.emit({
          event: 'failure-diagnostic',
          data: {
            runtime: 'available',
            heapUsed: 123,
            receivePhase: 'CoordinatorWait',
            phaseElapsedMs: 100,
          },
          at: 0,
        }),
      )
      return
    }
    if (command.type === 'heartbeat') {
      this.heartbeats += 1
      queueMicrotask(() =>
        this.emit({ event: 'heartbeat', data: { nonce: command['nonce'] }, at: 0 }),
      )
      return
    }
    this.commands.push(command)
    const enqueuedAt = performance.now()
    this.queue = this.queue.then(async () => {
      this.startedTypes.push(command.type)
      this.emit({
        event: 'command-start',
        data: {
          id: command.id,
          type: command.type,
          queueDurationMs: performance.now() - enqueuedAt,
        },
        at: 0,
      })
      if (command.type === 'send' && this.blockSend) {
        await new Promise(() => undefined)
      }
      const result =
        command.type === 'start'
          ? { matchId: String(command['matchId'] ?? `match-${++this.matches}`) }
          : undefined
      this.emit({ event: 'reply', data: { id: command.id, result }, at: 0 })
    })
  }

  terminate(): void {
    this.terminated = true
  }

  emit(event: BrowserEngineEvent): void {
    this.onmessage?.({ data: event } as MessageEvent<BrowserEngineEvent>)
  }
}

function sink() {
  const batches: GreFrameBatch[] = []
  let errors = 0
  const value: GreFrameSink = {
    onOpen() {},
    onBatch: (batch) => batches.push(batch),
    onReset() {},
    onClose() {},
    onError: () => {
      errors += 1
    },
  }
  return { value, batches, errors: () => errors }
}

function engineWith(worker: FakeWorker): BrowserEngine {
  return new BrowserEngine(
    () => {},
    () => worker as unknown as Worker,
  )
}

const wait = (milliseconds: number) => new Promise((resolve) => setTimeout(resolve, milliseconds))

async function stateFrame(worker: Pick<FakeWorker, 'emit'>, matchId: string, gameStateId: number) {
  const bytes = await encodeMessage('MatchServiceToClientMessage', {
    greToClientEvent: {
      greToClientMessages: [{ type: 2, gameStateMessage: { gameStateId } }],
    },
  })
  worker.emit({
    event: 'frame',
    data: { matchId, seat: 1, payload: bytes },
    at: 0,
  })
}

describe('BrowserEngine', () => {
  it('sends the fixed puzzle content to the worker and reuses it on a warm retry', async () => {
    const worker = new FakeWorker()
    const engine = engineWith(worker)
    const puzzle = { id: 'bolt-at-three-v1', text: '[metadata]\nGoal:Win' }

    await engine.createMatch('', '', 42, 'puzzle', 'first', puzzle)
    await engine.createMatch('', '', 42, 'puzzle', 'retry', puzzle)

    expect(worker.commands.filter((command) => command.type === 'start')).toEqual([
      expect.objectContaining({
        gameType: 'puzzle',
        puzzleId: puzzle.id,
        puzzleText: puzzle.text,
        matchId: 'first',
      }),
      expect.objectContaining({
        gameType: 'puzzle',
        puzzleId: puzzle.id,
        puzzleText: puzzle.text,
        matchId: 'retry',
      }),
    ])
    expect(worker.commands.filter((command) => command.type === 'initialize')).toHaveLength(1)
    engine.dispose()
  })

  it('carries stable match identity and Commander format to the worker', async () => {
    const worker = new FakeWorker()
    const engine = engineWith(worker)

    const match = await engine.createMatch(
      '99 Island\nCommander\n1 Empress Galina',
      '99 Mountain\nCommander\n1 Zo-Zu the Punisher',
      42,
      'commander',
      'browser-stable-id',
    )

    expect(match.matchId).toBe('browser-stable-id')
    expect(worker.commands.at(-1)).toMatchObject({
      type: 'start',
      matchId: 'browser-stable-id',
      gameType: 'commander',
      seed: 42,
    })
    engine.dispose()
  })

  it('reports an unplayable launch deck without failing the engine', async () => {
    const worker = new FakeWorker()
    const engine = engineWith(worker)
    worker.rejectNextStart = {
      seat: 2,
      problem: 'no-commander',
      detail: 'Commander section is empty',
    }

    const error: unknown = await engine
      .createMatch('99 Island\nCommander\n1 Empress Galina', '60 Forest', 42, 'commander')
      .then(
        () => null,
        (error: unknown) => error,
      )

    expect(error).toBeInstanceOf(BrowserDeckRejected)
    expect(error).not.toBeInstanceOf(BrowserEngineFailure)
    expect((error as BrowserDeckRejected).seat).toBe(2)
    expect((error as Error).message).toBe(
      'The opponent deck has no commander. Choose a Commander deck for your opponent.',
    )
    expect(engine.diagnostics().failed).toBe(false)
    expect(worker.terminated).toBe(false)

    const next = await engine.createMatch('deck 1', 'deck 2', 43)
    expect(next.matchId).toBe('match-1')
    expect(worker.commands.map((command) => command.type)).toEqual(['initialize', 'start', 'start'])
    engine.dispose()
  })

  it('suppresses delivery only for requested replay sends and rejects a retired source', async () => {
    const worker = new FakeWorker()
    const engine = engineWith(worker)
    const first = await engine.createMatch('deck 1', 'deck 2', 42)
    await engine.sendAndWait(first.source, new Uint8Array([1]), true)
    await engine.sendAndWait(first.source, new Uint8Array([2]))
    expect(worker.commands.filter((command) => command.type === 'send')).toEqual([
      expect.objectContaining({ payload: new Uint8Array([1]), silent: true }),
      expect.objectContaining({ payload: new Uint8Array([2]) }),
    ])
    expect(worker.commands.at(-1)?.['silent']).toBeUndefined()
    await engine.createMatch('deck 1', 'deck 2', 42)
    const error: unknown = await engine.sendAndWait(first.source, new Uint8Array([1]), true).then(
      () => null,
      (error: unknown) => error,
    )
    expect(String(error)).toContain('retired')
    engine.dispose()
  })

  it('initializes once and closes the old match before a warm second start', async () => {
    const worker = new FakeWorker()
    const engine = engineWith(worker)

    const first = await engine.createMatch('deck 1', 'deck 2', 42)
    first.source.start(sink().value)
    const second = await engine.createMatch('deck 3', 'deck 4', 43)

    expect(first.matchId).toBe('match-1')
    expect(second.matchId).toBe('match-2')
    expect(worker.commands.map((command) => command.type)).toEqual([
      'initialize',
      'start',
      'close',
      'start',
    ])
    expect(worker.commands.filter((command) => command.type === 'initialize')).toHaveLength(1)
    expect(first.source.isOpen).toBe(false)
    expect(() => first.source.send(new Uint8Array([1]))).toThrow('closed')
  })

  it('bounds lazy production worker ownership across reuse and disposal', async () => {
    const workers: FakeWorker[] = []
    const release: BrowserRelease = {
      schemaVersion: 2,
      releaseId: 'test-release',
      assets: [
        {
          path: 'web/engine-wasm-worker.js',
          url: '/browser-engine/objects/test/engine-wasm-worker.js',
          bytes: 1,
          sha256: 'test',
        },
      ],
      startupAssets: [],
      runtimes: { wasm: { worker: 'web/engine-wasm-worker.js', startupAssets: [] } },
    }
    const createWorker = () => {
      const worker = new FakeWorker()
      workers.push(worker)
      return worker as unknown as Worker
    }
    const engine = new BrowserEngine(
      () => {},
      createWorker,
      {},
      () => Promise.resolve(release),
    )
    let resolveRelease!: (release: BrowserRelease) => void
    const pendingRelease = new Promise<BrowserRelease>((resolve) => {
      resolveRelease = resolve
    })
    const disposedEngine = new BrowserEngine(
      () => {},
      createWorker,
      {},
      () => pendingRelease,
    )
    try {
      await engine.createMatch('deck 1', 'deck 2', 42, 'constructed', 'first')
      await engine.createMatch('deck 1', 'deck 2', 43, 'constructed', 'second')

      expect(workers[0]!.commands.filter(({ type }) => type === 'initialize')).toHaveLength(1)

      const disposedStart = disposedEngine.createMatch('deck 1', 'deck 2', 44)
      await Promise.resolve()
      disposedEngine.dispose()
      resolveRelease(release)

      await disposedStart.then(
        () => {
          throw new Error('Expected disposed launch to fail')
        },
        (error: unknown) => expect(error).toHaveProperty('message', 'Browser engine disposed'),
      )
      expect(workers).toHaveLength(1)
    } finally {
      engine.dispose()
      disposedEngine.dispose()
    }
  })

  it('routes frames and inputs only to their designated seat in a friends match', async () => {
    const worker = new FakeWorker()
    const engine = engineWith(worker)
    const guestFrames: [number, Uint8Array][] = []
    try {
      const matchId = '38a3b49f-0751-4490-a844-386a166c5a07'
      const match = await engine.createFriendMatch(
        ['host', 'two', 'computer', 'four'],
        [1, 2, 4],
        42,
        'commander',
        (seat, bytes) => guestFrames.push([seat, bytes]),
        matchId,
      )
      expect(match.matchId).toBe(matchId)
      expect(worker.commands.find((command) => command.type === 'start')).toMatchObject({
        gameType: 'commander',
        people: [1, 2, 4],
        additionalAiDecks: ['computer', 'four'],
        matchId,
      })
      const host = sink()
      match.source.start(host.value)
      const hostFrame = await encodeMessage('MatchServiceToClientMessage', {})
      const guestFrame = Uint8Array.of(2)
      for (const seat of [4, 2]) {
        worker.emit({
          event: 'frame',
          data: { matchId: match.matchId, seat, payload: guestFrame },
          at: 0,
        })
      }
      worker.emit({
        event: 'frame',
        data: { matchId: match.matchId, seat: 1, payload: hostFrame },
        at: 0,
      })
      await match.source.flush()
      expect(guestFrames).toEqual([
        [4, guestFrame],
        [2, guestFrame],
      ])
      expect(host.batches).toHaveLength(1)
      expect(host.errors()).toBe(0)

      match.source.send(Uint8Array.of(1))
      await match.receiveGuest(4, Uint8Array.of(2))
      await match.detachGuest(4)
      expect(
        worker.commands.filter((command) => command.type === 'send').map(({ seat }) => seat),
      ).toEqual([1, 4])
      expect(worker.commands.at(-1)).toMatchObject({ type: 'detach-guest', seat: 4 })
      await engine.createMatch('solo', 'computer', 42)
      await match.receiveGuest(4, Uint8Array.of(2)).then(
        () => {
          throw new Error('A retired guest could still send')
        },
        (error: unknown) =>
          expect(error).toHaveProperty('message', 'Browser match source is retired'),
      )
    } finally {
      engine.dispose()
    }
  })

  it('does not deliver a late old-match frame to the second match', async () => {
    const worker = new FakeWorker()
    const engine = engineWith(worker)
    const first = await engine.createMatch('deck 1', 'deck 2', 42)
    const firstSink = sink()
    first.source.start(firstSink.value)
    const bytes = await encodeMessage('MatchServiceToClientMessage', {})
    const second = await engine.createMatch('deck 3', 'deck 4', 43)
    const secondSink = sink()
    second.source.start(secondSink.value)
    worker.emit({
      event: 'frame',
      data: { matchId: first.matchId, seat: 1, payload: bytes },
      at: 0,
    })
    worker.emit({ event: 'closed', data: first.matchId, at: 0 })
    worker.emit({
      event: 'frame',
      data: { matchId: second.matchId, seat: 1, payload: bytes },
      at: 0,
    })
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(firstSink.batches).toHaveLength(0)
    expect(firstSink.errors()).toBe(0)
    expect(secondSink.batches).toHaveLength(1)
    expect(second.source.isOpen).toBe(true)
    expect(() => first.source.start(firstSink.value)).toThrow('retired')
  })

  it('filters stale match errors and keeps command errors away from a healthy source', async () => {
    const worker = new FakeWorker()
    const events: BrowserEngineEvent[] = []
    const engine = new BrowserEngine(
      (event) => events.push(event),
      () => worker as unknown as Worker,
    )
    const first = await engine.createMatch('deck 1', 'deck 2', 42)
    first.source.start(sink().value)
    const second = await engine.createMatch('deck 3', 'deck 4', 43)
    const observer = sink()
    second.source.start(observer.value)

    worker.emit({
      event: 'match-error',
      data: JSON.stringify([first.matchId, 'old failure']),
      at: 0,
    })
    worker.emit({
      event: 'command-error',
      data: { type: 'metadata', message: 'metadata failed' },
      at: 1,
    })
    expect(observer.errors()).toBe(0)
    expect(events.filter((event) => event.event === 'error')).toHaveLength(0)
    expect(events.at(-1)).toEqual({
      event: 'command-error',
      data: { type: 'metadata', message: 'metadata failed' },
      at: 1,
    })

    worker.emit({
      event: 'match-error',
      data: JSON.stringify([second.matchId, 'active failure']),
      at: 2,
    })
    expect(observer.errors()).toBe(1)
    await wait(0)
    const failure = events.at(-1)?.data
    expect(failure).toBeInstanceOf(BrowserEngineFailure)
    expect((failure as BrowserEngineFailure).message).toBe('active failure')
    expect((failure as BrowserEngineFailure).diagnostic).toMatchObject({
      category: 'runtime',
      operation: 'match',
      kind: 'engine-error',
      lastStage: 'match-started',
    })
  })

  it('notifies the active source before an error callback disposes the engine', async () => {
    const worker = new FakeWorker()
    const observer = sink()
    const engine = new BrowserEngine(
      (event) => {
        if (event.event === 'error') {
          engine.dispose()
        }
      },
      () => worker as unknown as Worker,
    )
    const match = await engine.createMatch('deck 1', 'deck 2', 42)
    match.source.start(observer.value)

    worker.emit({
      event: 'match-error',
      data: JSON.stringify([match.matchId, 'active failure']),
      at: 0,
    })

    expect(observer.errors()).toBe(1)
    await wait(0)
    expect(engine.diagnostics().disposed).toBe(true)
  })

  it('delivers queued frames before closing a source', async () => {
    const order: string[] = []
    const source = new BrowserMatchSource({ send() {} }, 'match-1')
    source.start({
      onOpen() {},
      onBatch: () => order.push('frame'),
      onReset() {},
      onClose: () => order.push('close'),
      onError() {},
    })
    const bytes = await encodeMessage('MatchServiceToClientMessage', {})
    source.receiveFrame(bytes)
    source.receiveClose()
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(order).toEqual(['frame', 'close'])
    expect(source.isOpen).toBe(false)
    expect(() => source.start(sink().value)).toThrow('retired')
  })

  it('rejects pending and future RPCs when disposed', async () => {
    const worker = new FakeWorker()
    worker.respond = false
    const engine = engineWith(worker)
    const pending = engine.createMatch('deck 1', 'deck 2', 42)
    await Promise.resolve()

    engine.dispose()

    expect(worker.terminated).toBe(true)
    expect(pending).rejects.toThrow('disposed')
  })

  it('rejects worker failures and closes a failed generation before retrying', async () => {
    const worker = new FakeWorker()
    worker.failNextStart = true
    const engine = engineWith(worker)

    expect(engine.createMatch('deck 1', 'deck 2', 42)).rejects.toThrow('launch failed')
    const match = await engine.createMatch('deck 1', 'deck 2', 43)

    expect(match.matchId).toBe('match-1')
    expect(worker.commands.map((command) => command.type)).toEqual([
      'initialize',
      'start',
      'close',
      'start',
    ])
  })

  it('retries a failed close before starting another match', async () => {
    const worker = new FakeWorker()
    const engine = engineWith(worker)
    const first = await engine.createMatch('deck 1', 'deck 2', 42)
    first.source.start(sink().value)
    worker.failNextClose = true

    expect(engine.createMatch('deck 3', 'deck 4', 43)).rejects.toThrow('close failed')
    const match = await engine.createMatch('deck 3', 'deck 4', 43)

    expect(match.matchId).toBe('match-2')
    expect(worker.commands.map((command) => command.type)).toEqual([
      'initialize',
      'start',
      'close',
      'close',
      'start',
    ])
  })

  it('terminates the previous worker before a bounded replacement and ignores its late callbacks', async () => {
    const workers: FakeWorker[] = []
    const events: BrowserEngineEvent[] = []
    const engine = new BrowserEngine(
      (event) => events.push(event),
      () => {
        if (workers.length) {
          expect(workers.at(-1)!.terminated).toBe(true)
        }
        const worker = new FakeWorker()
        workers.push(worker)
        return worker as unknown as Worker
      },
      { maxMatchesPerWorker: 2 },
    )
    const first = await engine.createMatch('a', 'b', 42)
    first.source.start(sink().value)
    const oldCallback = workers[0]!.onmessage!
    await engine.createMatch('a', 'b', 43)
    const third = await engine.createMatch('c', 'd', 44)
    const latest = sink()
    third.source.start(latest.value)
    oldCallback({
      data: { event: 'error', data: 'old failure', at: 0 },
    } as MessageEvent<BrowserEngineEvent>)

    expect(workers).toHaveLength(2)
    expect(workers[1]!.commands.map((command) => command.type)).toEqual(['initialize', 'start'])
    expect(first.source.isRetired).toBe(true)
    expect(latest.errors()).toBe(0)
    expect(engine.diagnostics()).toMatchObject({ generation: 2, matches: 1, failed: false })
    expect(events.filter((event) => event.event === 'engine-recycled')).toHaveLength(1)
    engine.dispose()
  })

  it('starts a sixth match while the fifth still awaits a send', async () => {
    const workers: FakeWorker[] = []
    const engine = new BrowserEngine(
      () => {},
      () => {
        const worker = new FakeWorker()
        workers.push(worker)
        return worker as unknown as Worker
      },
    )
    let previous: BrowserMatch | null = null
    for (let seed = 1; seed <= 5; seed += 1) {
      previous = await engine.createMatch('a', 'b', seed)
      previous.source.start(sink().value)
    }
    workers[0]!.holdSends = true
    previous!.source.send(new Uint8Array([1]))
    await Promise.resolve()

    const sixth = await engine.createMatch('a', 'b', 6)
    const latest = sink()
    sixth.source.start(latest.value)
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(workers).toHaveLength(2)
    expect(previous!.source.isRetired).toBe(true)
    expect(latest.errors()).toBe(0)
    expect(engine.diagnostics()).toMatchObject({ generation: 2, matches: 1, failed: false })
    engine.dispose()
  })

  it('retries initialization in a fresh worker after a download failure', async () => {
    const first = new FakeWorker()
    first.failNextInitialize = true
    const second = new FakeWorker()
    const workers = [first, second]
    const engine = new BrowserEngine(
      () => {},
      () => workers.shift() as unknown as Worker,
    )

    expect(engine.createMatch('a', 'b', 42)).rejects.toThrow('catalog unavailable')
    expect(first.terminated).toBe(true)
    await engine.createMatch('a', 'b', 42)
    expect(second.commands.map((command) => command.type)).toEqual(['initialize', 'start'])
    expect(engine.diagnostics().generation).toBe(2)
    engine.dispose()
  })

  it('marks a start the worker failed on a stalled download', async () => {
    const worker = new FakeWorker()
    worker.failNextInitialize = true
    worker.initializeFailure = { stalled: true }
    const engine = new BrowserEngine(
      () => {},
      () => worker as unknown as Worker,
    )
    const failure = (await engine
      .createMatch('a', 'b', 42)
      .catch((error: unknown) => error)) as BrowserEngineFailure
    expect(failure.diagnostic).toMatchObject({ kind: 'command-error', downloadStalled: true })
    engine.dispose()
  })

  it('classifies a start whose module the browser did not compile in time', async () => {
    const worker = new FakeWorker()
    worker.failNextInitialize = true
    worker.initializeFailure = { compileTimedOut: true }
    const engine = new BrowserEngine(
      () => {},
      () => worker as unknown as Worker,
    )
    // As a real Wasm worker, so the category comes from the stage, not a missing loader.
    worker.emit({
      event: 'worker-online',
      data: { runtimeReady: true, runtimeVersion: 'wasm' },
      at: 0,
    })
    worker.emit({ event: 'module-verified', at: 0 })
    const failure = (await engine
      .createMatch('a', 'b', 42)
      .catch((error: unknown) => error)) as BrowserEngineFailure
    expect(failure.diagnostic).toMatchObject({
      kind: 'compile-timeout',
      category: 'runtime',
      lastStage: 'module-verified',
    })
    expect(startStage(failure.diagnostic)).toBe('module-compile')
    engine.dispose()
  })

  it('classifies a start the live worker refused as from an older page', async () => {
    const worker = new FakeWorker()
    worker.failNextInitialize = true
    worker.initializeFailure = { stalePage: true }
    const engine = new BrowserEngine(
      () => {},
      () => worker as unknown as Worker,
    )
    const failure = (await engine
      .createMatch('a', 'b', 42)
      .catch((error: unknown) => error)) as BrowserEngineFailure
    expect(failure.diagnostic).toMatchObject({ kind: 'stale-page', operation: 'initialize' })
    engine.dispose()
  })

  it('times out an unresponsive worker and can start a fresh game', async () => {
    const first = new FakeWorker()
    first.respond = false
    const second = new FakeWorker()
    const workers = [first, second]
    const engine = new BrowserEngine(
      () => {},
      () => workers.shift() as unknown as Worker,
      { initializationTimeoutMs: 10 },
    )

    expect(engine.createMatch('a', 'b', 42)).rejects.toThrow('timed out')
    expect(first.terminated).toBe(true)
    expect(engine.diagnostics().failed).toBe(true)
    await engine.createMatch('a', 'b', 42)
    expect(engine.diagnostics().failed).toBe(false)
    engine.dispose()
  })

  it('keeps initializing while downloads make progress past the initialize budget', async () => {
    const worker = new FakeWorker()
    worker.respond = false
    const engine = new BrowserEngine(
      () => {},
      () => worker as unknown as Worker,
      { initializationTimeoutMs: 50 },
    )
    const launch = engine.createMatch('a', 'b', 42)
    for (let elapsed = 0; elapsed < 120; elapsed += 20) {
      await new Promise((resolve) => setTimeout(resolve, 20))
      worker.emit({ event: 'download-progress', data: { bytes: elapsed }, at: 0 })
    }
    expect(engine.diagnostics().failed).toBe(false)
    const initialize = worker.commands.find((command) => command.type === 'initialize')!
    worker.emit({ event: 'reply', data: { id: initialize.id, result: 'v1' }, at: 0 })
    worker.respond = true
    await launch
    expect(engine.diagnostics().failed).toBe(false)
    engine.dispose()
  })

  it('keeps initializing while the worker compiles the module, past the download ceiling', async () => {
    const worker = new FakeWorker()
    worker.respond = false
    const engine = new BrowserEngine(
      () => {},
      () => worker as unknown as Worker,
      { initializationTimeoutMs: 50 },
    )
    const launch = engine.createMatch('a', 'b', 42).catch((error: unknown) => error)
    await new Promise((resolve) => setTimeout(resolve, 10))
    worker.emit({ event: 'module-verified', at: 0 })
    // Ticks for 200 ms: past the 50 ms idle deadline and the 150 ms download ceiling.
    for (let elapsed = 0; elapsed < 200; elapsed += 20) {
      await new Promise((resolve) => setTimeout(resolve, 20))
      worker.emit({ event: 'module-compiling', data: { elapsedMs: elapsed }, at: 0 })
    }
    expect(engine.diagnostics().failed).toBe(false)
    const initialize = worker.commands.find((command) => command.type === 'initialize')!
    expect((initialize as Record<string, unknown>)['moduleCompileLimitMs']).toBe(
      ENGINE_RUNTIME.moduleCompileLimitMs,
    )
    // A worker that stops reporting fails at the idle deadline.
    const failure = (await launch) as BrowserEngineFailure
    expect(failure.diagnostic).toMatchObject({
      kind: 'timeout',
      commandDeadline: 'idle',
      lastStage: 'module-verified',
    })
    engine.dispose()
  })

  it('compile progress extends only initialize, never past its own ceiling', async () => {
    const deadlines: string[] = []
    const tracker = new BrowserCommandTracker({
      timeoutFor: () => 40,
      ceilingFor: () => 60,
      onTimeout: ({ deadline }) => deadlines.push(deadline),
    })
    const { id, promise } = tracker.enqueue('initialize')
    void promise.catch(() => undefined)
    tracker.started(id, 0)
    const ceilingAt = Date.now() + 100
    const startedAt = Date.now()
    while (deadlines.length === 0 && Date.now() - startedAt < 300) {
      await new Promise((resolve) => setTimeout(resolve, 10))
      tracker.compileProgress(startedAt, ceilingAt)
    }
    expect(deadlines).toEqual(['ceiling'])
    expect(Date.now() - startedAt).toBeGreaterThanOrEqual(95)
    expect(Date.now() - startedAt).toBeLessThan(160)
    // A match command ignores it.
    const send = tracker.enqueue('send')
    void send.promise.catch(() => undefined)
    tracker.started(send.id, 0)
    tracker.compileProgress(Date.now(), Date.now() + 1_000)
    await new Promise((resolve) => setTimeout(resolve, 60))
    expect(deadlines).toEqual(['ceiling', 'idle'])
  })

  it('the download ceiling does not count the time the module spent compiling', async () => {
    const deadlines: string[] = []
    const tracker = new BrowserCommandTracker({
      timeoutFor: () => 40,
      ceilingFor: () => 100,
      onTimeout: ({ deadline }) => deadlines.push(deadline),
    })
    const { id, promise } = tracker.enqueue('initialize')
    void promise.catch(() => undefined)
    tracker.started(id, 0)
    const startedAt = Date.now()
    const tick = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
    // Compiles for 120 ms, then downloads the catalog.
    while (Date.now() - startedAt < 120) {
      await tick(10)
      tracker.compileProgress(startedAt, startedAt + 1_000)
    }
    while (Date.now() - startedAt < 190) {
      await tick(10)
      tracker.downloadProgress()
    }
    // Past the 100 ms ceiling, which now ends 100 ms after the compile.
    expect(deadlines).toEqual([])
    while (deadlines.length === 0 && Date.now() - startedAt < 400) {
      await tick(10)
      tracker.downloadProgress()
    }
    expect(deadlines).toEqual(['ceiling'])
    expect(Date.now() - startedAt).toBeLessThan(300)
  })

  it('extends a match start that is downloading runtime classes past the command timeout', async () => {
    const worker = new FakeWorker()
    worker.holdStarts = true
    const engine = new BrowserEngine(
      () => {},
      () => worker as unknown as Worker,
      { commandTimeoutMs: 50 },
    )
    const launch = engine.createMatch('a', 'b', 42)
    for (let elapsed = 0; elapsed < 120; elapsed += 20) {
      await new Promise((resolve) => setTimeout(resolve, 20))
      worker.emit({ event: 'download-progress', data: { bytes: elapsed }, at: 0 })
    }
    expect(engine.diagnostics().failed).toBe(false)
    const start = worker.commands.find((command) => command.type === 'start')!
    worker.emit({ event: 'reply', data: { id: start.id, result: { matchId: 'm1' } }, at: 0 })
    await launch
    expect(engine.diagnostics().failed).toBe(false)
    engine.dispose()
  })

  it('stops extending a command at three times its timeout', async () => {
    const worker = new FakeWorker()
    worker.respond = false
    const engine = new BrowserEngine(
      () => {},
      () => worker as unknown as Worker,
      { initializationTimeoutMs: 30 },
    )
    const launch = engine.createMatch('a', 'b', 42).catch((error: unknown) => error)
    const startedAt = Date.now()
    let failure: unknown = null
    void launch.then((value) => (failure = value))
    let bytes = 0
    let lastAccepted = 0
    while (!failure && Date.now() - startedAt < 300) {
      await new Promise((resolve) => setTimeout(resolve, 10))
      if (failure || engine.diagnostics().failed) {
        break
      }
      bytes += 1000
      lastAccepted = bytes
      worker.emit({ event: 'download-progress', data: { bytes }, at: 0 })
    }
    expect((failure as Error).message).toContain('timed out')
    expect(Date.now() - startedAt).toBeLessThan(150)
    expect(Date.now() - startedAt).toBeGreaterThanOrEqual(80)
    const { diagnostic } = failure as BrowserEngineFailure
    expect(diagnostic.commandDeadline).toBe('ceiling')
    expect(lastAccepted).toBeGreaterThan(1000)
    expect(diagnostic.downloadedBytes).toBe(lastAccepted)
    // Bytes kept arriving until the ceiling fired.
    expect(diagnostic.downloadIdleMs).toBeGreaterThanOrEqual(0)
    expect(diagnostic.downloadIdleMs).toBeLessThan(30)
    engine.dispose()
  })

  it('reports a download that stops before the ceiling as an idle timeout with its bytes', async () => {
    const worker = new FakeWorker()
    worker.respond = false
    const engine = new BrowserEngine(
      () => {},
      () => worker as unknown as Worker,
      { initializationTimeoutMs: 40 },
    )
    const launch = engine.createMatch('a', 'b', 42).catch((error: unknown) => error)
    for (const bytes of [1000, 2000]) {
      await new Promise((resolve) => setTimeout(resolve, 10))
      worker.emit({ event: 'download-progress', data: { bytes }, at: 0 })
    }
    const { diagnostic } = (await launch) as BrowserEngineFailure
    expect(diagnostic.commandDeadline).toBe('idle')
    expect(diagnostic.downloadedBytes).toBe(2000)
    // How long the download had been silent: the idle deadline, not the whole start.
    expect(diagnostic.downloadIdleMs).toBeGreaterThanOrEqual(35)
    expect(diagnostic.downloadIdleMs).toBeLessThan(80)
    engine.dispose()
  })

  it('reports an initialize with no download progress as an idle timeout of zero bytes', async () => {
    const worker = new FakeWorker()
    worker.respond = false
    const engine = new BrowserEngine(
      () => {},
      () => worker as unknown as Worker,
      { initializationTimeoutMs: 10 },
    )
    const failure = (await engine
      .createMatch('a', 'b', 42)
      .catch((error: unknown) => error)) as BrowserEngineFailure
    expect(failure.diagnostic.commandDeadline).toBe('idle')
    expect(failure.diagnostic.downloadedBytes).toBe(0)
    expect(failure.diagnostic.downloadIdleMs).toBeUndefined()
    engine.dispose()
  })

  it('download progress never shortens a send deadline set by game progress', async () => {
    const tracker = new BrowserCommandTracker({ timeoutFor: () => 40, onTimeout: () => timeouts++ })
    let timeouts = 0
    const { id, promise } = tracker.enqueue('send')
    void promise.catch(() => undefined)
    tracker.started(id, 0)
    const startedAt = Date.now()
    // Game progress keeps the send alive towards the 120 ms download ceiling.
    while (Date.now() - startedAt < 100) {
      await new Promise((resolve) => setTimeout(resolve, 15))
      tracker.progress()
    }
    // With little ceiling left, download bytes must not cut the 40 ms game-progress deadline.
    tracker.downloadProgress()
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(timeouts).toBe(0)
    tracker.rejectAll(new Error('done'))
  })

  it('labels a send idle when game progress re-armed it after download progress', async () => {
    const deadlines: string[] = []
    const tracker = new BrowserCommandTracker({
      timeoutFor: () => 80,
      ceilingFor: () => 120,
      onTimeout: ({ deadline }) => deadlines.push(deadline),
    })
    const { id, promise } = tracker.enqueue('send')
    void promise.catch(() => undefined)
    tracker.started(id, 0)
    // Progress at 60 ms caps the deadline at the 120 ms ceiling; game progress at 80 ms
    // re-arms it uncapped to 160 ms, leaving 40 ms of slack before the capped timer.
    await new Promise((resolve) => setTimeout(resolve, 60))
    tracker.downloadProgress()
    await new Promise((resolve) => setTimeout(resolve, 20))
    tracker.progress()
    await new Promise((resolve) => setTimeout(resolve, 130))
    expect(deadlines).toEqual(['idle'])
    tracker.rejectAll(new Error('done'))
  })

  it('attributes metadata timeouts to the catalog operation and last successful stage', async () => {
    const worker = new FakeWorker()
    const engine = new BrowserEngine(
      () => {},
      () => worker as unknown as Worker,
      { commandTimeoutMs: 5 },
    )
    await engine.createMatch('a', 'b', 42)
    worker.respond = false

    const failure = await engine.fetchCardMeta([1]).catch((error: unknown) => error)

    expect(failure).toBeInstanceOf(BrowserEngineFailure)
    expect((failure as BrowserEngineFailure).diagnostic).toMatchObject({
      category: 'catalog',
      operation: 'metadata',
      kind: 'timeout',
      lastStage: 'match-started',
      commandPhase: 'execution',
      queueDurationMs: 0,
      timerLatenessMs: expect.any(Number),
      heartbeatState: 'responsive',
    })
    engine.dispose()
  })

  it('attributes a queued metadata timeout to the active send command', async () => {
    const worker = new SerializedWorker()
    const events: BrowserEngineEvent[] = []
    const engine = new BrowserEngine(
      (event) => events.push(event),
      () => worker as unknown as Worker,
      { commandTimeoutMs: 50, heartbeatIntervalMs: 2, heartbeatTimeoutMs: 50 },
    )
    const match = await engine.createMatch('a', 'b', 42)
    match.source.start(sink().value)
    worker.blockSend = true

    match.source.send(new Uint8Array([1]))
    const metadata = engine.fetchCardMeta([1]).catch((error: unknown) => error)
    for (const id of [1, 2, 3, 4]) {
      await wait(20)
      await stateFrame(worker, match.matchId, id)
      await match.source.flush()
      expect(engine.diagnostics().failed).toBe(false)
      expect(worker.startedTypes).toEqual(['initialize', 'start', 'send'])
    }
    for (let attempt = 0; attempt < 20 && !worker.terminated; attempt++) {
      await wait(5)
    }

    const failure = await metadata
    expect(failure).toBeInstanceOf(BrowserEngineFailure)
    expect((failure as BrowserEngineFailure).diagnostic).toMatchObject({
      category: 'runtime',
      operation: 'send',
      kind: 'timeout',
      lastStage: 'match-started',
      commandPhase: 'execution',
      heartbeatState: 'responsive',
    })
    expect(worker.startedTypes).toEqual(['initialize', 'start', 'send'])
    expect(worker.heartbeats).toBeGreaterThan(0)
    expect(worker.terminated).toBe(true)
    engine.dispose()
  })

  it('keeps an advancing send alive beyond its deadline, then expires after progress stops', async () => {
    const worker = new FakeWorker()
    const engine = new BrowserEngine(
      () => {},
      () => worker as unknown as Worker,
      {
        commandTimeoutMs: 50,
      },
    )
    const match = await engine.createMatch('a', 'b', 42)
    match.source.start(sink().value)
    worker.respond = false
    const send = engine
      .sendAndWait(match.source, new Uint8Array([1]))
      .catch((error: unknown) => error)
    for (const id of [1, 2, 3, 4]) {
      await wait(20)
      await stateFrame(worker, match.matchId, id)
      await match.source.flush()
      expect(engine.diagnostics().failed).toBe(false)
    }
    const failure = await send
    expect((failure as BrowserEngineFailure).diagnostic).toMatchObject({
      operation: 'send',
      commandPhase: 'execution',
      kind: 'timeout',
    })
    engine.dispose()
  })

  it('does not extend sends for repeated, older or foreign game states', async () => {
    const worker = new FakeWorker()
    const engine = new BrowserEngine(
      () => {},
      () => worker as unknown as Worker,
      {
        commandTimeoutMs: 50,
      },
    )
    const match = await engine.createMatch('a', 'b', 42)
    match.source.start(sink().value)
    await stateFrame(worker, match.matchId, 10)
    await match.source.flush()
    worker.respond = false
    const send = engine
      .sendAndWait(match.source, new Uint8Array([1]))
      .catch((error: unknown) => error)
    const states = [
      [match.matchId, 10],
      [match.matchId, 9],
      ['foreign', 100],
    ] as const
    for (let i = 0; i < 6; i++) {
      const [matchId, id] = states[i % states.length]!
      await wait(10)
      await stateFrame(worker, matchId, id)
      await match.source.flush()
    }
    expect(engine.diagnostics().failed).toBe(true)
    const failure = await send
    expect((failure as BrowserEngineFailure).diagnostic).toMatchObject({
      operation: 'send',
      kind: 'timeout',
    })
    engine.dispose()
  })

  it('game state progress does not extend metadata execution or command dispatch', async () => {
    for (const emitCommandStart of [true, false]) {
      const worker = new FakeWorker()
      const engine = new BrowserEngine(
        () => {},
        () => worker as unknown as Worker,
        {
          commandTimeoutMs: 50,
        },
      )
      const match = await engine.createMatch('a', 'b', 42)
      match.source.start(sink().value)
      worker.respond = false
      worker.emitCommandStart = emitCommandStart
      const metadata = engine.fetchCardMeta([1]).catch((error: unknown) => error)
      for (const id of [1, 2, 3, 4, 5, 6]) {
        await wait(10)
        await stateFrame(worker, match.matchId, id)
        await match.source.flush()
      }
      expect(engine.diagnostics().failed).toBe(true)
      const failure = await metadata
      expect((failure as BrowserEngineFailure).diagnostic).toMatchObject({
        operation: 'metadata',
        kind: 'timeout',
        commandPhase: emitCommandStart ? 'execution' : 'dispatch',
      })
      engine.dispose()
    }
  })

  it('game state progress does not replace a missing worker heartbeat', async () => {
    const worker = new FakeWorker()
    const engine = new BrowserEngine(
      () => {},
      () => worker as unknown as Worker,
      {
        commandTimeoutMs: 100,
        heartbeatIntervalMs: 2,
        heartbeatTimeoutMs: 40,
      },
    )
    const match = await engine.createMatch('a', 'b', 42)
    match.source.start(sink().value)
    worker.respond = false
    worker.respondHeartbeat = false
    const send = engine
      .sendAndWait(match.source, new Uint8Array([1]))
      .catch((error: unknown) => error)
    for (const id of [1, 2, 3]) {
      await wait(10)
      await stateFrame(worker, match.matchId, id)
      await match.source.flush()
    }
    const failure = await send
    expect((failure as BrowserEngineFailure).diagnostic).toMatchObject({
      operation: 'heartbeat',
      kind: 'timeout',
    })
    engine.dispose()
  })

  it('busy marks keep a silent send and its heartbeat alive, then report the wait', async () => {
    const worker = new FakeWorker()
    const events: BrowserEngineEvent[] = []
    const engine = new BrowserEngine(
      (event) => events.push(event),
      () => worker as unknown as Worker,
      {
        commandTimeoutMs: 40,
        heartbeatIntervalMs: 2,
        heartbeatTimeoutMs: 40,
        busyCapMs: 1_000,
        busyReportMs: 100,
      },
    )
    const match = await engine.createMatch('a', 'b', 42)
    match.source.start(sink().value)
    worker.respond = false
    worker.respondHeartbeat = false
    const send = engine.sendAndWait(match.source, new Uint8Array([1]))
    // Four times both deadlines, one mark every 10 ms and no frame.
    for (let i = 0; i < 16; i++) {
      await wait(10)
      worker.emit({ event: 'busy', at: 0 })
    }
    expect(engine.diagnostics().failed).toBe(false)
    expect(events.filter((event) => event.event === 'busy').length).toBe(16)
    await stateFrame(worker, match.matchId, 1)
    await match.source.flush()
    const id = worker.commands.find((command) => command.type === 'send')!.id
    worker.emit({ event: 'reply', data: { id }, at: 0 })
    await send
    const waits = events.filter((event) => event.event === 'busy-wait')
    expect(waits).toHaveLength(1)
    expect((waits[0]!.data as { durationMs: number }).durationMs).toBeGreaterThanOrEqual(140)
    engine.dispose()
  })

  it('one busy mark after a long answered stretch is not reported as a busy wait', async () => {
    const worker = new FakeWorker()
    const events: BrowserEngineEvent[] = []
    const engine = new BrowserEngine(
      (event) => events.push(event),
      () => worker as unknown as Worker,
      { heartbeatIntervalMs: 2, heartbeatTimeoutMs: 40, busyReportMs: 100 },
    )
    const match = await engine.createMatch('a', 'b', 42)
    match.source.start(sink().value)
    worker.respond = false
    const send = engine.sendAndWait(match.source, new Uint8Array([1]))
    // An AI turn that answers heartbeats but sends no frame, then one mark just before the frame.
    await wait(150)
    worker.emit({ event: 'busy', at: 0 })
    await stateFrame(worker, match.matchId, 1)
    await match.source.flush()
    const id = worker.commands.find((command) => command.type === 'send')!.id
    worker.emit({ event: 'reply', data: { id }, at: 0 })
    await send
    expect(events.some((event) => event.event === 'busy-wait')).toBe(false)
    engine.dispose()
  })

  it('an engine that keeps marking busy past the busy cap still fails', async () => {
    const worker = new FakeWorker()
    const events: BrowserEngineEvent[] = []
    const engine = new BrowserEngine(
      (event) => events.push(event),
      () => worker as unknown as Worker,
      {
        commandTimeoutMs: 40,
        heartbeatIntervalMs: 2,
        heartbeatTimeoutMs: 40,
        busyCapMs: 100,
      },
    )
    const match = await engine.createMatch('a', 'b', 42)
    match.source.start(sink().value)
    worker.respond = false
    worker.respondHeartbeat = false
    const send = engine
      .sendAndWait(match.source, new Uint8Array([1]))
      .catch((error: unknown) => error)
    const startedAt = Date.now()
    let failure: unknown
    void send.then((value) => (failure = value))
    while (failure === undefined && Date.now() - startedAt < 1_000) {
      await wait(5)
      worker.emit({ event: 'busy', at: 0 })
    }
    expect(failure).toBeInstanceOf(BrowserEngineFailure)
    expect((failure as BrowserEngineFailure).diagnostic).toMatchObject({ kind: 'timeout' })
    // Not before the cap, and within one deadline after it.
    expect(Date.now() - startedAt).toBeGreaterThanOrEqual(100)
    expect(Date.now() - startedAt).toBeLessThan(400)
    expect(events.some((event) => event.event === 'busy-wait')).toBe(false)
    engine.dispose()
  })

  it('distinguishes a command that never starts from an execution stall', async () => {
    const worker = new FakeWorker()
    const engine = new BrowserEngine(
      () => {},
      () => worker as unknown as Worker,
      { commandTimeoutMs: 5 },
    )
    await engine.createMatch('a', 'b', 42)
    worker.emitCommandStart = false
    worker.respond = false

    const failure = await engine.fetchCardMeta([1]).catch((error: unknown) => error)

    expect((failure as BrowserEngineFailure).diagnostic).toMatchObject({
      operation: 'metadata',
      kind: 'timeout',
      commandPhase: 'dispatch',
    })
    engine.dispose()
  })

  it('rearms a command deadline when the host timer fires late', async () => {
    const worker = new FakeWorker()
    const engine = new BrowserEngine(
      () => {},
      () => worker as unknown as Worker,
      { commandTimeoutMs: 10 },
    )
    const originalNow = Date.now
    let now = 0
    Date.now = () => now
    try {
      await engine.createMatch('a', 'b', 42)
      worker.respond = false
      const metadata = engine.fetchCardMeta([1])
      await Promise.resolve()
      now = 40_000
      await wait(15)

      expect(engine.diagnostics().failed).toBe(false)
      const command = worker.commands.at(-1)!
      worker.emit({ event: 'reply', data: { id: command.id, result: {} }, at: 0 })
      expect(metadata).resolves.toEqual(new Map())
    } finally {
      Date.now = originalNow
      engine.dispose()
    }
  })

  it('stops a failed worker, rejects outstanding calls and retires its match', async () => {
    const first = new FakeWorker()
    const second = new FakeWorker()
    const workers = [first, second]
    const engine = new BrowserEngine(
      () => {},
      () => workers.shift() as unknown as Worker,
    )
    const match = await engine.createMatch('a', 'b', 42)
    const observer = sink()
    match.source.start(observer.value)
    first.respond = false
    const pending = engine.fetchCardMeta([1])
    first.onerror!({ message: 'worker crashed' } as ErrorEvent)

    expect(pending).rejects.toThrow('worker crashed')
    expect(first.terminated).toBe(true)
    expect(observer.errors()).toBe(1)
    expect(match.source.isRetired).toBe(true)
    await engine.createMatch('a', 'b', 43)
    expect(engine.diagnostics().generation).toBe(2)
    engine.dispose()
  })

  it('keeps a responsive active worker healthy while heartbeat pings run', async () => {
    const worker = new FakeWorker()
    const engine = new BrowserEngine(
      () => {},
      () => worker as unknown as Worker,
      { heartbeatIntervalMs: 2, heartbeatTimeoutMs: 10 },
    )
    const match = await engine.createMatch('a', 'b', 42)

    await wait(15)

    expect(worker.heartbeats).toBeGreaterThan(0)
    expect(engine.diagnostics()).toMatchObject({ failed: false, disposed: false })
    expect(match.source.isRetired).toBe(false)
    worker.emit({ event: 'closed', data: match.matchId, at: 0 })
    const idleHeartbeats = worker.heartbeats
    await wait(15)
    expect(worker.heartbeats).toBe(idleHeartbeats)
    expect(engine.diagnostics()).toMatchObject({ failed: false, disposed: false })
    engine.dispose()
  })

  it('retires a worker that misses heartbeat and retries in a fresh generation', async () => {
    const first = new FakeWorker()
    first.respondHeartbeat = false
    const second = new FakeWorker()
    const workers = [first, second]
    const events: BrowserEngineEvent[] = []
    const engine = new BrowserEngine(
      (event) => events.push(event),
      () => workers.shift() as unknown as Worker,
      { heartbeatIntervalMs: 2, heartbeatTimeoutMs: 5 },
    )
    const firstMatch = await engine.createMatch('a', 'b', 42)
    const observer = sink()
    firstMatch.source.start(observer.value)

    for (let attempt = 0; attempt < 50 && !first.terminated; attempt++) {
      await wait(10)
    }

    expect(first.terminated).toBe(true)
    expect(observer.errors()).toBe(1)
    expect(events.at(-1)).toMatchObject({
      event: 'error',
      data: expect.objectContaining({
        message: expect.stringContaining('heartbeat timed out'),
        diagnostic: expect.objectContaining({ operation: 'heartbeat', kind: 'timeout' }),
      }),
    })
    const secondMatch = await engine.createMatch('a', 'b', 43)
    expect(secondMatch.matchId).toBe('match-1')
    expect(engine.diagnostics()).toMatchObject({ generation: 2, matches: 1, failed: false })
    engine.dispose()
  })

  it('clears heartbeat timers on dispose and ignores stale worker heartbeat events', async () => {
    const worker = new FakeWorker()
    const events: BrowserEngineEvent[] = []
    const engine = new BrowserEngine(
      (event) => events.push(event),
      () => worker as unknown as Worker,
      { heartbeatIntervalMs: 2, heartbeatTimeoutMs: 5 },
    )
    await engine.createMatch('a', 'b', 42)
    const oldCallback = worker.onmessage!
    const heartbeatCount = worker.heartbeats

    engine.dispose()
    oldCallback({
      data: { event: 'heartbeat', data: { nonce: 1 }, at: 0 },
    } as MessageEvent<BrowserEngineEvent>)
    await wait(15)

    expect(worker.terminated).toBe(true)
    expect(worker.heartbeats).toBe(heartbeatCount)
    expect(events.filter((event) => event.event === 'error')).toHaveLength(0)
  })

  it('cleans up the heartbeat interval when posting the first ping fails', async () => {
    const worker = new FakeWorker()
    worker.throwHeartbeat = true
    const events: BrowserEngineEvent[] = []
    const engine = new BrowserEngine(
      (event) => events.push(event),
      () => worker as unknown as Worker,
      { heartbeatIntervalMs: 2, heartbeatTimeoutMs: 5 },
    )

    await engine.createMatch('a', 'b', 42)
    await wait(15)

    expect(worker.terminated).toBe(true)
    expect(worker.heartbeats).toBe(1)
    expect(events.at(-1)).toMatchObject({
      event: 'error',
      data: expect.objectContaining({
        message: 'heartbeat post failed',
        diagnostic: expect.objectContaining({ operation: 'heartbeat', kind: 'post-message' }),
      }),
    })
    expect(engine.diagnostics().failed).toBe(true)
    engine.dispose()
  })

  it('replaces a heartbeat whose host deadline fired late', async () => {
    const worker = new FakeWorker()
    worker.respondHeartbeat = false
    worker.heartbeatResponseAfter = 2
    const engine = new BrowserEngine(
      () => {},
      () => worker as unknown as Worker,
      { heartbeatIntervalMs: 2, heartbeatTimeoutMs: 5 },
    )
    const originalNow = Date.now
    let now = 0
    Date.now = () => now
    try {
      await engine.createMatch('a', 'b', 42)
      now = 8
      await wait(10)

      expect(worker.heartbeats).toBeGreaterThan(1)
      expect(engine.diagnostics().failed).toBe(false)
      await wait(2)
      expect(engine.diagnostics().failed).toBe(false)
    } finally {
      Date.now = originalNow
      engine.dispose()
    }
  })
  it('retains correlated payload-free history and inspects a blocked send outside its queue', async () => {
    const worker = new SerializedWorker()
    const events: BrowserEngineEvent[] = []
    const engine = new BrowserEngine(
      (e) => events.push(e),
      () => worker as unknown as Worker,
      { commandTimeoutMs: 10 },
    )
    const match = await engine.createMatch('private deck', 'other deck', 42)
    match.source.start(sink().value)
    const payload = await encodeMessage('ClientToGREMessage', {
      type: 15,
      gameStateId: 91,
      respId: 99,
    })
    const input = await encodeMessage('ClientToMatchServiceMessage', { payload })
    worker.blockSend = true
    match.source.send(input)
    for (let i = 0; i < 40 && !worker.terminated; i++) {
      await wait(5)
    }
    const diagnostic = (events.find((e) => e.event === 'error')!.data as BrowserEngineFailure)
      .diagnostic
    expect(diagnostic.commandId).toBeGreaterThan(0)
    expect(diagnostic.snapshot).toMatchObject({
      runtime: 'available',
      heapUsed: 123,
      receivePhase: 'CoordinatorWait',
      commandId: diagnostic.commandId,
      commandPhase: 'execution',
      failureOperation: 'send',
      failureKind: 'timeout',
    })
    expect(diagnostic.snapshot!.commands).toContainEqual(
      expect.objectContaining({
        id: diagnostic.commandId,
        event: 'enqueue',
        operation: 'send',
        type: 15,
        gameStateId: 91,
        respId: 99,
      }),
    )
    expect(JSON.stringify(diagnostic.snapshot)).not.toContain('private deck')
    expect(events.some((e) => e.event === 'failure-diagnostic')).toBe(false)
    engine.dispose()
  })

  it('collects runtime diagnostics before retiring a host-reported terminal failure', async () => {
    const worker = new FakeWorker()
    const events: BrowserEngineEvent[] = []
    const engine = new BrowserEngine(
      (event) => events.push(event),
      () => worker as unknown as Worker,
    )
    await engine.createMatch('a', 'b', 42)
    worker.emit({
      event: 'worker-online',
      data: { runtimeReady: true, runtimeVersion: '4.3' },
      at: 0,
    })
    const capture = engine.terminateWithFailure('progress stopped', {
      category: 'progress',
      operation: 'progress',
      kind: 'timeout',
      lastStage: 'match-started',
    })
    expect(worker.terminated).toBe(false)
    await capture
    const failure = events.find((event) => event.event === 'error')!.data as BrowserEngineFailure
    expect(failure.diagnostic).toMatchObject({
      operation: 'progress',
      snapshot: { runtime: 'available', runtimeVersion: '4.3', receivePhase: 'CoordinatorWait' },
    })
    expect(worker.terminated).toBe(true)
    engine.dispose()
  })

  it('bounds failure collection when the worker cannot answer and permits a fresh retry', async () => {
    const first = new FakeWorker()
    first.respondDiagnostic = false
    const next = new FakeWorker()
    const workers = [first, next]
    const events: BrowserEngineEvent[] = []
    const engine = new BrowserEngine(
      (e) => events.push(e),
      () => workers.shift() as unknown as Worker,
      { commandTimeoutMs: 5, diagnosticTimeoutMs: 10 },
    )
    await engine.createMatch('a', 'b', 42)
    expect(first.commands.some((c) => c.type === 'failure-diagnostic')).toBe(false)
    first.respond = false
    const error = await engine.fetchCardMeta([1]).catch((e) => e)
    expect(error.diagnostic.snapshot.runtime).toBe('timed-out')
    expect(first.terminated).toBe(true)
    await engine.createMatch('a', 'b', 43)
    expect(next.terminated).toBe(false)
    engine.dispose()
  })
})

it('active input correlation survives a saturated metadata command buffer', async () => {
  const history = new BrowserDiagnostics()
  history.command(1, 'send', 'enqueue')
  const payload = await encodeMessage('ClientToGREMessage', {
    type: 15,
    gameStateId: 91,
    respId: 99,
  })
  await history.input(1, await encodeMessage('ClientToMatchServiceMessage', { payload }))
  history.command(1, 'send', 'start')
  for (let id = 2; id < 100; id++) {
    history.command(id, 'metadata', 'enqueue')
  }
  const snapshot = history.snapshot()
  expect(snapshot.commands).toHaveLength(32)
  expect(snapshot.commands[0]).toMatchObject({ id: 1, type: 15, gameStateId: 91, respId: 99 })
  history.output([{ type: 12, gameStateId: 179, msgId: 188 }])
  expect(history.snapshot().lastOutput).toMatchObject({ type: 12, gameStateId: 179, msgId: 188 })
})

it('keeps initialization clocks separate, rejects stale attribution and resets cached marks', () => {
  const history = new BrowserDiagnostics()
  history.initialize(7, 3, 'test-release', 1)
  history.command(7, 'initialize', 'start')
  const mark = (stage: string, workerElapsedMs: number, commandId = 7, generation = 3) =>
    history.initializeMark(stage, { commandId, generation, workerElapsedMs })
  mark('initializing', 0, 6)
  mark('initializing', 0, 7, 2)
  expect(history.snapshot(undefined, true).initialization!.marks).toHaveLength(0)
  mark('initializing', 0)
  mark('facade-ready', 90000)
  mark('facade-ready', 90001)
  const snapshot = history.snapshot({ runtime: 'timed-out' }, true)
  expect(snapshot.initialization!.marks.map((m) => m.stage)).toEqual([
    'initializing',
    'facade-ready',
  ])
  expect(snapshot.initialization!.marks[1].hostElapsedMs).toBeLessThan(90000)
  expect(snapshot.initialization!.marks[1].workerElapsedMs).toBe(90000)
  expect(history.snapshot().initialization).toBeUndefined()
  expect(
    history.snapshot(
      { initializationResources: { commandId: 6, generation: 3, started: 999 } },
      true,
    ).initialization!.resources,
  ).toBeUndefined()
  history.reset()
  expect(history.snapshot(undefined, true).initialization).toBeUndefined()
  history.initialize(8, 4, 'next-release', 180000)
  mark('initializing', 0)
  expect(history.snapshot(undefined, true).initialization!.marks).toHaveLength(0)
  history.command(8, 'initialize', 'start')
  history.initializeMark('initializing', { commandId: 8, generation: 4, workerElapsedMs: 0 })
  history.command(8, 'initialize', 'reply')
  expect(history.snapshot(undefined, true).initialization).toBeUndefined()
})

it("keeps the Wasm worker's shorter mark sequence and its module path", () => {
  const history = new BrowserDiagnostics()
  history.initialize(7, 3, 'test-release', 60000)
  history.command(7, 'initialize', 'start')
  for (const [stage, workerElapsedMs] of [
    ['initializing', 0],
    ['facade-ready', 40],
    ['jars-ready', 50],
  ] as const) {
    history.initializeMark(stage, { commandId: 7, generation: 3, workerElapsedMs })
  }
  const snapshot = history.snapshot(
    {
      runtime: 'unavailable',
      initializationResources: {
        commandId: 7,
        generation: 3,
        started: 3,
        completed: 2,
        firstFailure: { path: '/wasm/engine-wasm.wasm.br', kind: 'decode', workerElapsedMs: 30 },
      },
    },
    true,
  )
  expect(snapshot.initialization!.marks.map((m) => m.stage)).toEqual([
    'initializing',
    'facade-ready',
  ])
  expect(sanitizeBrowserFailureSnapshot(snapshot)!.initialization!.resources!.firstFailure).toEqual(
    { path: '/wasm/engine-wasm.wasm.br', kind: 'decode', workerElapsedMs: 30 },
  )
})

it('keeps a failed recovery replay operation and kind through sanitization', () => {
  const snapshot = sanitizeBrowserFailureSnapshot({
    runtime: 'wasm',
    failureOperation: 'recovery',
    failureKind: 'replay-error',
    commands: [],
  })
  expect(snapshot).toMatchObject({ failureOperation: 'recovery', failureKind: 'replay-error' })
})

it('keeps a start refused as from an older page through sanitization', () => {
  const snapshot = sanitizeBrowserFailureSnapshot({
    runtime: 'wasm',
    failureOperation: 'initialize',
    failureKind: 'stale-page',
    commands: [],
  })
  expect(snapshot).toMatchObject({ failureKind: 'stale-page' })
})

it('keeps limited command names through sanitization', () => {
  for (const operation of ['draft', 'draft-complete', 'sealed']) {
    const snapshot = sanitizeBrowserFailureSnapshot({
      runtime: 'wasm',
      failureOperation: operation,
      commands: [{ id: 1, operation, event: 'error', atMs: 2 }],
    })!
    expect(snapshot.failureOperation).toBe(operation)
    expect(snapshot.commands[0]!.operation).toBe(operation)
  }
})

it('keeps only release asset paths in initialization resources, through repeated sanitization', () => {
  const resources = (firstFailure: Record<string, unknown>) =>
    sanitizeBrowserFailureSnapshot({
      runtime: 'unavailable',
      initialization: {
        commandId: 7,
        generation: 3,
        releaseId: 'test-release',
        budgetMs: 180000,
        marks: [],
        resources: {
          started: 5,
          completed: 4,
          firstFailure: { kind: 'http', status: 503, workerElapsedMs: 1, ...firstFailure },
          arbitrary: 'private payload',
        },
      },
    })!
  const stalled = sanitizeBrowserFailureSnapshot({
    runtime: 'unavailable',
    initialization: {
      commandId: 7,
      generation: 3,
      releaseId: 'test-release',
      budgetMs: 180000,
      marks: [],
      resources: {
        started: 5,
        completed: 4,
        retried: 2,
        firstFailure: { path: '/catalog/catalog.zip.br', kind: 'stall', workerElapsedMs: 1 },
      },
    },
  })!
  expect(stalled.initialization!.resources).toEqual({
    started: 5,
    completed: 4,
    retried: 2,
    firstFailure: { path: '/catalog/catalog.zip.br', kind: 'stall', workerElapsedMs: 1 },
  })
  const snapshot = resources({ path: '/catalog/catalog.zip.br' })
  expect(snapshot.initialization!.resources).toEqual({
    started: 5,
    completed: 4,
    firstFailure: {
      path: '/catalog/catalog.zip.br',
      kind: 'http',
      status: 503,
      workerElapsedMs: 1,
    },
  })
  expect(sanitizeBrowserFailureSnapshot(snapshot)).toEqual(snapshot)
  for (const path of [
    '/catalog/x.zip?token=secret',
    'https://user:secret@evil.invalid/catalog/x',
    '/catalog/../private',
    '/lib/test.jar',
  ]) {
    expect(resources({ path }).initialization!.resources!.firstFailure).toBeUndefined()
  }
})

for (const facadeReady of [false, true]) {
  it(`falls back to cached initialization marks ${facadeReady ? 'after' : 'before'} the engine is ready with the unchanged one-second diagnostic wait`, async () => {
    jest.useFakeTimers()
    try {
      const settle = async (milliseconds: number) => {
        jest.advanceTimersByTime(milliseconds)
        for (let turn = 0; turn < 10; turn++) {
          await Promise.resolve()
        }
      }
      const worker = new FakeWorker()
      worker.respond = false
      worker.respondDiagnostic = false
      const events: BrowserEngineEvent[] = []
      const engine = new BrowserEngine(
        (e) => events.push(e),
        () => worker as unknown as Worker,
        { initializationTimeoutMs: 20 },
      )
      const start = engine
        .createMatch('private deck', 'b', 42)
        .catch((e) => e as BrowserEngineFailure)
      await settle(5)
      const command = worker.commands.find((c) => c.type === 'initialize')!
      for (const [stage, elapsed] of [
        ['initializing', 0],
        ['facade-ready', 11],
      ] as const) {
        if (stage === 'facade-ready' && !facadeReady) {
          continue
        }
        worker.emit({
          event: stage,
          data: {
            commandId: command.id,
            generation: command['generation'],
            workerElapsedMs: elapsed,
          },
          at: 999999,
        })
      }
      await settle(50)
      expect(worker.terminated).toBe(false)
      expect(events.filter((e) => e.event === 'error')).toHaveLength(0)
      await settle(1_000)
      const error = (await start) as BrowserEngineFailure
      expect(error.diagnostic.snapshot).toMatchObject({
        runtime: 'timed-out',
        initialization: {
          commandId: command.id,
          generation: 1,
          budgetMs: 20,
          nominalBudgetRemainingMs: 0,
        },
      })
      expect(error.diagnostic.snapshot!.initialization!.marks.map((m) => m.stage)).toEqual([
        'initializing',
        ...(facadeReady ? ['facade-ready'] : []),
      ])
      expect(error.diagnostic.snapshot!.initialization!.hostElapsedMs).toBeGreaterThanOrEqual(1000)
      expect(error.diagnostic.snapshot!.initialization!.resources).toBeUndefined()
      expect(events.filter((e) => e.event === 'error')).toHaveLength(1)
      expect(worker.commands.filter((c) => c.type === 'initialize')).toHaveLength(1)
      expect(worker.diagnosticRequests).toBe(1)
      expect(worker.terminated).toBe(true)
      engine.dispose()
    } finally {
      jest.useRealTimers()
    }
  })
}
