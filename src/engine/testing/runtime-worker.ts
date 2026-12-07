import type { BrowserEngineEvent } from '../worker/browser-match-source'
import type { BrowserRelease } from '../worker/browser-release'

export type WorkerCommand = { type: string; id?: number; [key: string]: unknown }
/** How a fake start fails: at given stages, by a script error, or by never answering `initialize`. */
export type InitializeFailure = { stages: readonly string[] } | 'worker-error' | 'hang'

export const CHEERPJ_URL = '/browser-engine/objects/c/engine-worker.js'
export const WASM_URL = '/browser-engine/objects/w/engine-wasm-worker.js'

/** A release with CheerpJ and, unless omitted, Wasm runtime entries. */
export function runtimeRelease(
  wasm: 'entry' | 'none' | 'missing-worker' = 'entry',
): BrowserRelease {
  return {
    schemaVersion: 2,
    releaseId: 'release-1',
    assets: [
      { path: 'web/engine-worker.js', url: CHEERPJ_URL, bytes: 1, sha256: 'c' },
      ...(wasm === 'missing-worker'
        ? []
        : [{ path: 'web/engine-wasm-worker.js', url: WASM_URL, bytes: 1, sha256: 'w' }]),
    ],
    startupAssets: ['web/engine-worker.js', 'lib/runtime.jar'],
    ...(wasm === 'none'
      ? {}
      : {
          runtimes: {
            cheerpj: {
              worker: 'web/engine-worker.js',
              startupAssets: ['web/engine-worker.js', 'lib/runtime.jar'],
            },
            wasm: {
              worker: 'web/engine-wasm-worker.js',
              startupAssets: ['web/engine-wasm-worker.js', 'wasm/engine.wasm'],
            },
          },
        }),
  }
}

/** Speaks the worker protocol; `initializeFailure` makes its next start fail at a stage. */
export class FakeRuntimeWorker {
  onmessage: ((event: MessageEvent<BrowserEngineEvent>) => void) | null = null
  onerror: ((event: ErrorEvent) => void) | null = null
  onmessageerror: (() => void) | null = null
  commands: WorkerCommand[] = []
  terminated = false
  initializeFailure: InitializeFailure | null = null
  failNextStart = false
  rejectNextStart = false
  readonly url: string

  constructor(url: string) {
    this.url = url
  }

  postMessage(command: WorkerCommand): void {
    if (command.type === 'failure-diagnostic') {
      queueMicrotask(() => this.emit('failure-diagnostic', { runtime: 'available' }))
      return
    }
    if (command.type === 'heartbeat') {
      queueMicrotask(() => this.emit('heartbeat', { nonce: command['nonce'] }))
      return
    }
    this.commands.push(command)
    queueMicrotask(() => this.dispatch(command))
  }

  private dispatch(command: WorkerCommand): void {
    this.emit('command-start', { id: command.id, type: command.type, queueDurationMs: 0 })
    const reply = (data: Record<string, unknown>) => this.emit('reply', { id: command.id, ...data })
    if (command.type === 'initialize') {
      const failure = this.initializeFailure
      this.emit('worker-online', { runtimeReady: true, runtimeVersion: 'test' })
      if (failure === 'worker-error') {
        this.onerror?.({ message: 'script failed' } as ErrorEvent)
        return
      }
      if (failure === 'hang') {
        return
      }
      for (const stage of failure?.stages ?? ['runtime-ready', 'initialized']) {
        this.emit(stage)
      }
      reply(failure ? { error: 'start failed' } : { result: 'catalog-1' })
      return
    }
    if (command.type === 'start') {
      if (this.failNextStart) {
        this.failNextStart = false
        reply({ error: 'launch failed' })
        return
      }
      if (this.rejectNextStart) {
        this.rejectNextStart = false
        reply({
          result: { deckRejected: { seat: 1, problem: 'invalid', detail: 'too few cards' } },
        })
        return
      }
      reply({ result: { matchId: String(command['matchId'] ?? 'match') } })
      return
    }
    reply({})
  }

  terminate(): void {
    this.terminated = true
  }

  emit(event: string, data?: unknown): void {
    this.onmessage?.({ data: { event, data, at: 0 } } as MessageEvent<BrowserEngineEvent>)
  }
}
