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
  desktopBrowser,
  deviceClass,
  ENGINE_RUNTIME,
  faultyWasmCastVersion,
  selectEngineRuntime,
  startStage,
  wasmEngineSupported,
  type EngineRuntimeDescriptor,
} from './browser-runtime'

/** Selects Wasm with the given limits in place of the shipped ones. */
function limits(descriptor: EngineRuntimeDescriptor) {
  return (manifest: BrowserRelease) => {
    const selection = selectEngineRuntime(manifest)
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

describe('engine runtime selection', () => {
  it('selects Wasm with the release entry', () => {
    expect(selectEngineRuntime(release())).toMatchObject({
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

  it.each([
    ['iPhone', 'iPhone; CPU iPhone OS 26_0 like Mac OS X', 5, [393, 852], 'phone'],
    [
      'iPhone asking for desktop sites',
      'Macintosh; Intel Mac OS X 10_15_7',
      5,
      [393, 852],
      'phone',
    ],
    ['Android phone', 'Linux; Android 16; Pixel 9', 5, [412, 915], 'phone'],
    ['iPad, which says it is a Mac', 'Macintosh; Intel Mac OS X 10_15_7', 5, [820, 1180], 'tablet'],
    ['Android tablet', 'Linux; Android 16; Pixel Tablet', 5, [1280, 800], 'tablet'],
    ['desktop', 'Macintosh; Intel Mac OS X 10_15_7', 0, [1728, 1117], 'desktop'],
  ] as const)(
    'tells a phone from a tablet: %s',
    (_name, system, touch, [width, height], device) => {
      const nav = { userAgent: `Mozilla/5.0 (${system})`, maxTouchPoints: touch }
      expect(deviceClass(nav, { width, height })).toBe(device)
    },
  )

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

  it('names iOS 18.4 and 18.5, whose WebKit fails the engine casts, on every iOS browser', () => {
    const safari = (device: string, os: string) =>
      `Mozilla/5.0 (${device}; CPU ${device === 'iPhone' ? 'iPhone ' : ''}OS ${os} like Mac OS X) ` +
      'AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1'
    expect(faultyWasmCastVersion({ userAgent: safari('iPhone', '18_5') })).toBe('18.5')
    expect(faultyWasmCastVersion({ userAgent: safari('iPad', '18_4_1') })).toBe('18.4')
    // An in-app browser carries no Safari version, only the OS one.
    const inApp =
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 ' +
      '(KHTML, like Gecko) Mobile/15E148 Instagram 380.0.0'
    expect(faultyWasmCastVersion({ userAgent: inApp })).toBe('18.5')
    for (const os of ['18_6', '18_3', '17_5', '26_0', '18_51']) {
      expect(faultyWasmCastVersion({ userAgent: safari('iPhone', os) })).toBeNull()
    }
    // iPadOS asking for desktop sites: a Macintosh user agent with touch points. A Mac on the
    // same Safari version runs the engine correctly.
    const desktop =
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) ' +
      'Version/18.5 Safari/605.1.15'
    expect(faultyWasmCastVersion({ userAgent: desktop, maxTouchPoints: 5 })).toBe('18.5')
    expect(faultyWasmCastVersion({ userAgent: desktop, maxTouchPoints: 0 })).toBeNull()
    expect(
      faultyWasmCastVersion({
        userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0.0.0 Safari/537.36',
        maxTouchPoints: 10,
      }),
    ).toBeNull()
    expect(faultyWasmCastVersion(undefined)).toBeNull()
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
    const engine = new BrowserEngine(
      () => {},
      undefined,
      {},
      () => Promise.resolve(release()),
    )
    try {
      expect(engine.checkDecklist('60 Forest', 'constructed', false)).rejects.toThrow(
        UPDATE_BROWSER,
      )
      expect(workers).toEqual([])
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
