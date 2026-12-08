import { describe, expect, it } from 'bun:test'
import type { BrowserEngineEvent } from './browser-match-source'
import { BrowserDeckRejected, BrowserEngine, BrowserEngineFailure } from './browser-engine'
import type { BrowserRelease } from './browser-release'
import { resetUnsupportedReportForTest, UPDATE_BROWSER } from './browser-support'
import {
  FakeRuntimeWorker as FakeWorker,
  runtimeRelease as release,
  WASM_URL,
  type InitializeFailure,
} from '../testing/runtime-worker'
import {
  clearRetiredRuntimeChoice,
  desktopBrowser,
  ENGINE_RUNTIME,
  RETIRED_RUNTIME_KEYS,
  selectEngineRuntime,
  startStage,
  wasmEngineSupported,
  type EngineRuntimeDescriptor,
} from './browser-runtime'

/** Selects Wasm with the given limits in place of the shipped ones. */
function limits(descriptor: EngineRuntimeDescriptor) {
  return (manifest: BrowserRelease) => {
    const selection = selectEngineRuntime(manifest, () => 'desktop')
    return selection && { ...selection, ...descriptor }
  }
}

/** An engine whose workers are fakes; `failures` configures each worker created, in order. */
function harness(
  manifest = release(),
  failures: (InitializeFailure | null)[] = [],
  select = limits(ENGINE_RUNTIME),
) {
  const workers: FakeWorker[] = []
  const events: BrowserEngineEvent[] = []
  const engine = new BrowserEngine(
    (event) => events.push(event),
    (url) => {
      const worker = new FakeWorker(url)
      worker.initializeFailure = failures[workers.length] ?? null
      workers.push(worker)
      return worker as unknown as Worker
    },
    {},
    () => Promise.resolve(manifest),
    select,
  )
  const errors = () =>
    events.filter((event) => event.event === 'error').map((event) => event.data as Error)
  return { engine, workers, events, errors }
}

function storage(values: Record<string, string> = {}) {
  return {
    values,
    removeItem: (key: string) => {
      delete values[key]
    },
  }
}

describe('engine runtime selection', () => {
  it('selects Wasm with the release entry and reports the device', () => {
    expect(selectEngineRuntime(release(), () => 'mobile')).toMatchObject({
      runtime: 'wasm',
      device: 'mobile',
      entry: { worker: 'web/engine-wasm-worker.js' },
      initializationTimeoutMs: 60_000,
      initializationCeilingMs: 540_000,
      aiTimeoutSeconds: 15,
    })
  })

  it('selects nothing from a release without a Wasm entry, and the start fails at the manifest', async () => {
    expect(selectEngineRuntime(release('none'))).toBeNull()
    const { engine, workers } = harness(release('none'))
    const failure = await engine.createMatch('a', 'b', 7).catch((error: unknown) => error)
    expect(failure).toBeInstanceOf(BrowserEngineFailure)
    expect(startStage((failure as BrowserEngineFailure).diagnostic)).toBe('manifest')
    expect(workers).toEqual([])
    engine.dispose()
  })

  it('reports each worker start with its runtime and device', async () => {
    const { engine, events } = harness()
    await engine.createMatch('a', 'b', 7)
    expect(
      events.filter((event) => event.event === 'runtime-selected').map((event) => event.data),
    ).toEqual([{ runtime: 'wasm', device: 'desktop' }])
    engine.dispose()
  })

  it('tells desktop browsers from phones and tablets', () => {
    const chrome =
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
    const firefox =
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0'
    expect(desktopBrowser({ userAgent: chrome, maxTouchPoints: 0 })).toBe(true)
    // A touch laptop keeps a fine primary pointer.
    expect(desktopBrowser({ userAgent: firefox, maxTouchPoints: 10 }, () => false)).toBe(true)
    // An Android tablet asking for desktop sites sends a Linux user agent, with touch as its
    // primary pointer.
    const linux =
      'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36'
    expect(
      desktopBrowser(
        { userAgent: linux, maxTouchPoints: 5, userAgentData: { mobile: false } },
        () => true,
      ),
    ).toBe(false)
    expect(desktopBrowser({ userAgent: linux, maxTouchPoints: 0 }, () => true)).toBe(true)
    expect(desktopBrowser({ userAgent: chrome, userAgentData: { mobile: false } })).toBe(true)
    expect(desktopBrowser({ userAgent: chrome, userAgentData: { mobile: true } })).toBe(false)
    expect(
      desktopBrowser({
        userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/131 Mobile',
      }),
    ).toBe(false)
    for (const device of ['iPhone', 'iPad', 'iPod touch']) {
      expect(
        desktopBrowser({ userAgent: `Mozilla/5.0 (${device}; CPU OS 18_0 like Mac OS X)` }),
      ).toBe(false)
    }
    // iPadOS asks for desktop sites with a Macintosh user agent; touch points give it away.
    expect(
      desktopBrowser({ userAgent: chrome.replace('Chrome/131.0.0.0 ', ''), maxTouchPoints: 5 }),
    ).toBe(false)
  })

  it('detects WasmGC with exception handling by validating a probe module', () => {
    expect(wasmEngineSupported()).toBe(true)
    expect(wasmEngineSupported({ validate: () => false })).toBe(false)
    expect(
      wasmEngineSupported({
        validate: () => {
          throw new Error('blocked')
        },
      }),
    ).toBe(false)
    expect(wasmEngineSupported({} as Pick<typeof WebAssembly, 'validate'>)).toBe(false)
  })

  it('clears a stored CheerpJ choice and the old rollout bucket from both stores', () => {
    const session = storage({ 'forgeweb:engine-runtime': 'cheerpj', other: 'kept' })
    const local = storage({
      'forgeweb:engine-runtime': 'cheerpj',
      'forgeweb:engine-rollout-bucket': '42',
    })
    const blocked = {
      removeItem: () => {
        throw new Error('denied')
      },
    }
    clearRetiredRuntimeChoice(() => [session, undefined, blocked, local])
    expect(session.values).toEqual({ other: 'kept' })
    expect(local.values).toEqual({})
    expect(RETIRED_RUNTIME_KEYS).toContain('forgeweb:engine-runtime')
  })
})

describe('engine start failures', () => {
  for (const [name, manifest, failure, stage] of [
    ['worker load', release(), 'worker-error', 'worker-load'],
    ['manifest', release('missing-worker'), null, 'manifest'],
    ['module compile', release(), { stages: [] }, 'module-compile'],
    [
      'catalog init',
      release(),
      { stages: ['runtime-ready', 'catalog-download-start'] },
      'catalog-init',
    ],
  ] as const) {
    it(`names a ${name} failure and reports it as the engine's error`, async () => {
      const { engine, errors } = harness(manifest, [failure])

      const error = await engine.createMatch('a', 'b', 7).catch((caught: unknown) => caught)

      expect(error).toBeInstanceOf(BrowserEngineFailure)
      expect(startStage((error as BrowserEngineFailure).diagnostic)).toBe(stage)
      expect(errors()).toEqual([error as Error])
      engine.dispose()
    })
  }

  it('retries a trapped start on a fresh worker that reaches runtime-ready', async () => {
    const { engine, workers, events } = harness(release(), [{ stages: [] }])

    expect(engine.createMatch('a', 'b', 7)).rejects.toThrow('start failed')
    expect(workers[0]!.terminated).toBe(true)

    const match = await engine.createMatch('a', 'b', 7, 'constructed', 'm')

    expect(match.matchId).toBe('m')
    expect(workers.map((worker) => worker.url)).toEqual([WASM_URL, WASM_URL])
    expect(workers[1]!.commands.map((command) => command.type)).toEqual(['initialize', 'start'])
    expect(events.filter((event) => event.event === 'runtime-ready')).toHaveLength(1)
    expect(events.find((event) => event.event === 'engine-recycled')?.data).toMatchObject({
      reason: 'recovery',
    })
    engine.dispose()
  })

  it('retries a failed start from a deck check, not only from a new game', async () => {
    const { engine, workers } = harness(release(), [{ stages: [] }])

    expect(engine.checkDecklist('60 Forest', 'constructed', false)).rejects.toThrow('start failed')
    await engine.checkDecklist('60 Forest', 'constructed', false)

    expect(workers).toHaveLength(2)
    expect(workers[0]!.terminated).toBe(true)
    expect(workers[1]!.commands.map((command) => command.type)).toEqual(['initialize', 'decklist'])
    engine.dispose()
  })

  it('keeps the worker after a deck rejection', async () => {
    const { engine, workers, errors } = harness()
    await engine.createMatch('a', 'b', 7)
    workers[0]!.rejectNextStart = true

    expect(await engine.createMatch('a', 'b', 7).catch((error: unknown) => error)).toBeInstanceOf(
      BrowserDeckRejected,
    )
    await engine.createMatch('a', 'b', 7)

    expect(workers.map((worker) => worker.url)).toEqual([WASM_URL])
    expect(errors()).toEqual([])
    engine.dispose()
  })
})

describe('engine limits', () => {
  it('limits AI decisions and passes the limit with each match start', async () => {
    const { engine, workers } = harness()
    await engine.createMatch('a', 'b', 7, 'constructed', 'm')
    const start = workers[0]!.commands.find((command) => command.type === 'start')!
    expect(start['aiTimeoutSeconds']).toBe(15)
    engine.dispose()
  })

  /**
   * A hung start fed download bytes every 50 ms until `feedMs`; answers its failure and when it
   * came. The 400 ms idle deadline leaves 350 ms for a pulse a loaded runner delays.
   */
  async function failureAfter(feedMs: number, ceilingMs: number) {
    const { engine, workers, errors } = harness(
      release(),
      ['hang'],
      limits({ initializationTimeoutMs: 400, initializationCeilingMs: ceilingMs }),
    )
    const launch = engine.createMatch('a', 'b', 7, 'constructed', 'm').catch(() => {})
    const startedAt = performance.now()
    let bytes = 0
    while (errors().length === 0) {
      await new Promise((resolve) => setTimeout(resolve, 50))
      if (performance.now() - startedAt < feedMs) {
        bytes += 1_000
        workers[0]!.emit('download-progress', { bytes })
      }
    }
    const elapsed = performance.now() - startedAt
    await launch
    const { diagnostic } = errors()[0] as BrowserEngineFailure
    engine.dispose()
    return { elapsed, diagnostic, bytes }
  }

  // No upper bounds on elapsed time: a loaded runner only delays the failure, and the deadline
  // that fired is named, so the idle and ceiling cases cannot pass for each other.
  it('lets a module download run past three deadlines, then fails at the idle deadline', async () => {
    // Bytes for 1.5 s, past 3 × 400 ms; then the 400 ms deadline applies, long before the ceiling.
    const { elapsed, diagnostic, bytes } = await failureAfter(1_500, 60_000)
    expect(elapsed).toBeGreaterThanOrEqual(1_500)
    expect(startStage(diagnostic)).toBe('module-compile')
    expect(diagnostic).toMatchObject({ commandDeadline: 'idle', downloadedBytes: bytes })
  })

  it('stops stretching a start at its ceiling', async () => {
    const { elapsed, diagnostic } = await failureAfter(Infinity, 2_000)
    expect(elapsed).toBeGreaterThanOrEqual(1_990)
    expect(diagnostic.commandDeadline).toBe('ceiling')
    expect(diagnostic.downloadedBytes).toBeGreaterThan(0)
  })
})

describe('unsupported browsers', () => {
  it('tells every engine user to update, before any worker starts', async () => {
    const workers: string[] = []
    const stubs: Record<string, unknown> = {
      window: { isSecureContext: true },
      location: { hostname: 'forge.example' },
      Worker: class {
        constructor(url: string) {
          workers.push(url)
        }
      },
    }
    // Other suites may have defined these read-only; redefine and restore each descriptor.
    const saved = Object.keys(stubs).map(
      (name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const,
    )
    for (const [name, value] of Object.entries(stubs)) {
      Object.defineProperty(globalThis, name, { configurable: true, writable: true, value })
    }
    const validate = WebAssembly.validate
    WebAssembly.validate = () => false
    // The real worker factory, as Draft, Sealed and deck checks use it.
    const events: string[] = []
    const engine = new BrowserEngine(
      (event) => events.push(event.event),
      undefined,
      {},
      () => Promise.resolve(release()),
    )
    try {
      expect(engine.checkDecklist('60 Forest', 'constructed', false)).rejects.toThrow(
        UPDATE_BROWSER,
      )
      expect(workers).toEqual([])
      expect(events).not.toContain('runtime-selected')
    } finally {
      engine.dispose()
      WebAssembly.validate = validate
      for (const [name, descriptor] of saved) {
        if (descriptor) {
          Object.defineProperty(globalThis, name, descriptor)
        } else {
          Reflect.deleteProperty(globalThis, name)
        }
      }
      resetUnsupportedReportForTest()
    }
  })
})
