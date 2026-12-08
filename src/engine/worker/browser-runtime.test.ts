import { describe, expect, it } from 'bun:test'
import type { BrowserEngineEvent } from './browser-match-source'
import { BrowserDeckRejected, BrowserEngine, type EngineRuntimeFallback } from './browser-engine'
import {
  CHEERPJ_URL,
  FakeRuntimeWorker as FakeWorker,
  runtimeRelease as release,
  WASM_URL,
  type InitializeFailure,
} from '../testing/runtime-worker'
import {
  desktopBrowser,
  ENGINE_ROLLOUT_BUCKET_KEY,
  ENGINE_RUNTIME_STORAGE_KEY,
  ENGINE_RUNTIMES,
  engineRolloutBucket,
  EngineRuntimePolicy,
  engineRuntimeOverride,
  wasmEngineSupported,
  type EngineRuntime,
  type EngineRuntimeDescriptor,
} from './browser-runtime'

function policy(
  options: {
    share?: number
    forced?: EngineRuntime
    capable?: boolean
    desktop?: boolean
    bucket?: () => number | null
    descriptors?: Record<EngineRuntime, EngineRuntimeDescriptor>
  } = {},
) {
  return new EngineRuntimePolicy({
    wasmShare: options.share ?? 100,
    override: () => options.forced ?? null,
    wasmSupported: () => options.capable ?? true,
    desktop: () => options.desktop ?? true,
    bucket: options.bucket ?? (() => null),
    ...(options.descriptors ? { descriptors: options.descriptors } : {}),
  })
}

/** An engine whose workers are fakes; `failures` configures each worker created, in order. */
function harness(
  runtimes: EngineRuntimePolicy,
  manifest = release(),
  failures: (InitializeFailure | null)[] = [],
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
    () => null,
    runtimes,
  )
  const fallbacks = () =>
    events
      .filter((event) => event.event === 'runtime-fallback')
      .map((event) => {
        const { from, to, stage } = event.data as EngineRuntimeFallback
        return { from, to, stage }
      })
  const errors = () => events.filter((event) => event.event === 'error')
  return { engine, workers, events, fallbacks, errors }
}

function storage(values: Record<string, string> = {}) {
  return {
    values,
    getItem: (key: string) => values[key] ?? null,
    setItem: (key: string, value: string) => {
      values[key] = value
    },
    removeItem: (key: string) => {
      delete values[key]
    },
  }
}

describe('engine runtime selection', () => {
  it('keeps CheerpJ at share 0 even when Wasm is available', () => {
    expect(policy({ share: 0 }).select(release()).runtime).toBe('cheerpj')
  })

  it('selects Wasm by default when the manifest has an entry and the browser validates it', () => {
    expect(policy().select(release())).toMatchObject({
      runtime: 'wasm',
      forced: false,
      entry: { worker: 'web/engine-wasm-worker.js' },
    })
  })

  it('selects CheerpJ silently without a Wasm manifest entry, even when forced', () => {
    expect(policy().select(release('none'))).toEqual({
      runtime: 'cheerpj',
      forced: false,
      reason: 'no-entry',
      wasmShare: 100,
      device: 'desktop',
      initializationTimeoutMs: 180_000,
      entry: { worker: 'web/engine-worker.js', startupAssets: release('none').startupAssets },
    })
    expect(policy({ forced: 'wasm' }).select(release('none')).runtime).toBe('cheerpj')
  })

  it('selects CheerpJ without the capability unless a tester forces Wasm', () => {
    expect(policy({ capable: false }).select(release()).runtime).toBe('cheerpj')
    expect(policy({ capable: false, forced: 'wasm' }).select(release())).toMatchObject({
      runtime: 'wasm',
      forced: true,
    })
    expect(policy({ forced: 'cheerpj' }).select(release())).toMatchObject({
      runtime: 'cheerpj',
      forced: true,
    })
  })

  it('admits a desktop browser to Wasm when its bucket is below the share', () => {
    const at = (share: number, bucket: number | null) =>
      policy({ share, bucket: () => bucket }).select(release())
    expect(at(30, 10)).toMatchObject({ runtime: 'wasm', forced: false, reason: 'rollout' })
    expect(at(30, 29).runtime).toBe('wasm')
    expect(at(30, 30)).toMatchObject({ runtime: 'cheerpj', reason: 'holdback', wasmShare: 30 })
    expect(at(30, 50).reason).toBe('holdback')
    // Lowering the share keeps the lower buckets on Wasm.
    expect(at(10, 9).runtime).toBe('wasm')
    expect(at(10, 10).runtime).toBe('cheerpj')
    // A browser without a bucket (no storage) stays out of a partial share.
    expect(at(30, null).reason).toBe('holdback')
  })

  it('needs no bucket at share 100 and admits nobody at share 0', () => {
    let draws = 0
    const bucket = () => {
      draws += 1
      return 0
    }
    expect(policy({ share: 100, bucket }).select(release()).reason).toBe('rollout')
    expect(policy({ share: 0, bucket }).select(release())).toMatchObject({
      runtime: 'cheerpj',
      reason: 'holdback',
      wasmShare: 0,
    })
    expect(draws).toBe(0)
  })

  it('reads the bucket once per page session', () => {
    let draws = 0
    const runtimes = policy({
      share: 30,
      bucket: () => {
        draws += 1
        return 5
      },
    })
    runtimes.select(release())
    runtimes.select(release())
    expect(draws).toBe(1)
  })

  it('phones and tablets follow the share', () => {
    for (const desktop of [true, false]) {
      const device = desktop ? 'desktop' : 'mobile'
      expect(policy({ share: 30, desktop, bucket: () => 29 }).select(release())).toMatchObject({
        runtime: 'wasm',
        reason: 'rollout',
        device,
      })
      expect(policy({ share: 30, desktop, bucket: () => 30 }).select(release())).toMatchObject({
        runtime: 'cheerpj',
        reason: 'holdback',
        device,
      })
      expect(policy({ share: 100, desktop }).select(release())).toMatchObject({
        runtime: 'wasm',
        device,
      })
      expect(policy({ share: 0, desktop, bucket: () => 0 }).select(release())).toMatchObject({
        runtime: 'cheerpj',
        reason: 'holdback',
        device,
      })
      expect(policy({ share: 30, desktop, bucket: () => null }).select(release()).reason).toBe(
        'holdback',
      )
      expect(policy({ desktop, capable: false }).select(release())).toMatchObject({
        reason: 'unsupported',
        device,
      })
    }
  })

  it('lets a forced runtime beat the share and the capability check', () => {
    expect(policy({ share: 0, desktop: false, forced: 'wasm' }).select(release())).toMatchObject({
      runtime: 'wasm',
      forced: true,
      reason: 'forced',
    })
    expect(policy({ forced: 'cheerpj' }).select(release()).reason).toBe('forced')
  })

  it('names why CheerpJ runs when the browser cannot validate Wasm', () => {
    expect(policy({ capable: false }).select(release()).reason).toBe('unsupported')
  })

  it('keeps one bucket per browser in local storage, drawn from crypto', () => {
    const values = storage()
    const random = (array: Uint32Array) => {
      array[0] = 1234
      return array
    }
    expect(engineRolloutBucket(values, random)).toBe(34)
    expect(values.values[ENGINE_ROLLOUT_BUCKET_KEY]).toBe('34')
    expect(
      engineRolloutBucket(values, () => {
        throw new Error('drawn again')
      }),
    ).toBe(34)
    // A damaged value is drawn again.
    values.values[ENGINE_ROLLOUT_BUCKET_KEY] = '100'
    expect(engineRolloutBucket(values, random)).toBe(34)
    // Default source draws a valid bucket.
    const fresh = engineRolloutBucket(storage())!
    expect(Number.isInteger(fresh) && fresh >= 0 && fresh < 100).toBe(true)
  })

  it('has no bucket when storage is unavailable', () => {
    expect(engineRolloutBucket(undefined)).toBeNull()
    const blocked = {
      getItem: () => {
        throw new Error('denied')
      },
      setItem: () => {},
    }
    expect(engineRolloutBucket(blocked)).toBeNull()
    const full = {
      getItem: () => null,
      setItem: () => {
        throw new Error('quota')
      },
    }
    expect(engineRolloutBucket(full)).toBeNull()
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

  it('reads the override from the tab query, then the device key, and ignores other values', () => {
    const session = storage()
    const local = storage({ [ENGINE_RUNTIME_STORAGE_KEY]: 'cheerpj' })
    expect(engineRuntimeOverride({ search: '', session, local })).toBe('cheerpj')
    expect(engineRuntimeOverride({ search: '?engine-runtime=wasm', session, local })).toBe('wasm')
    // The tab keeps the query override after navigation drops it.
    expect(engineRuntimeOverride({ search: '', session, local })).toBe('wasm')
    expect(engineRuntimeOverride({ search: '?engine-runtime=auto', session, local })).toBe(
      'cheerpj',
    )
    expect(
      engineRuntimeOverride({ search: '?engine-runtime=jvm', session, local: storage() }),
    ).toBeNull()
    expect(
      engineRuntimeOverride({
        search: '',
        session: undefined,
        local: storage({ [ENGINE_RUNTIME_STORAGE_KEY]: 'fast' }),
      }),
    ).toBeNull()
  })
})

describe('engine runtime fallback', () => {
  it('runs a manifest without a Wasm entry exactly as before', async () => {
    const legacy = harness(policy({ share: 0 }), release('none'))
    const withoutEntry = harness(policy(), release('none'))
    for (const { engine } of [legacy, withoutEntry]) {
      await engine.createMatch('a', 'b', 7, 'constructed', 'm')
      engine.dispose()
    }
    const trace = ({ workers, events }: ReturnType<typeof harness>) => ({
      urls: workers.map((worker) => worker.url),
      commands: workers.flatMap((worker) => worker.commands.map((command) => command.type)),
      events: events.map((event) => event.event),
    })
    expect(trace(withoutEntry)).toEqual(trace(legacy))
    expect(trace(legacy).urls).toEqual([CHEERPJ_URL])
    expect(withoutEntry.engine.engineRuntime).toBe('cheerpj')
  })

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
    it(`retries a ${name} failure on CheerpJ without reporting an engine error`, async () => {
      const runtimes = policy()
      const { engine, workers, fallbacks, errors, events } = harness(runtimes, manifest, [failure])

      const match = await engine.createMatch('a', 'b', 7, 'constructed', 'm')

      expect(match.matchId).toBe('m')
      expect(workers.map((worker) => worker.url).at(-1)).toBe(CHEERPJ_URL)
      expect(workers.slice(0, -1).every((worker) => worker.terminated)).toBe(true)
      expect(fallbacks()).toEqual([{ from: 'wasm', to: 'cheerpj', stage }])
      expect(errors()).toEqual([])
      expect(engine.engineRuntime).toBe('cheerpj')
      expect(events.find((event) => event.event === 'engine-recycled')?.data).toMatchObject({
        reason: 'fallback',
        runtime: 'cheerpj',
      })
      engine.dispose()
    })
  }

  it('gives each runtime its own initialization deadline, Wasm shorter than CheerpJ', () => {
    expect(ENGINE_RUNTIMES.cheerpj.initializationTimeoutMs).toBe(180_000)
    expect(ENGINE_RUNTIMES.wasm.initializationTimeoutMs).toBeLessThan(
      ENGINE_RUNTIMES.cheerpj.initializationTimeoutMs,
    )
    expect(policy().select(release())).toMatchObject({
      runtime: 'wasm',
      initializationTimeoutMs: ENGINE_RUNTIMES.wasm.initializationTimeoutMs,
    })
    expect(policy({ share: 0 }).select(release())).toMatchObject({
      runtime: 'cheerpj',
      initializationTimeoutMs: 180_000,
    })
  })

  it('falls back from a hung Wasm start at the Wasm deadline, then waits on CheerpJ’s', async () => {
    const runtimes = policy({
      descriptors: {
        wasm: { initializationTimeoutMs: 20 },
        cheerpj: { initializationTimeoutMs: 60 },
      },
    })
    const { engine, workers, fallbacks, errors } = harness(runtimes, release(), ['hang', 'hang'])
    const startedAt = performance.now()

    const failure = await engine.createMatch('a', 'b', 7).catch((error: unknown) => error)
    const elapsed = performance.now() - startedAt

    expect(workers.map((worker) => worker.url)).toEqual([WASM_URL, CHEERPJ_URL])
    expect(fallbacks()).toEqual([{ from: 'wasm', to: 'cheerpj', stage: 'module-compile' }])
    expect(String(failure)).toContain('initialize timed out')
    expect(errors()).toHaveLength(1)
    expect(elapsed).toBeGreaterThanOrEqual(75)
    engine.dispose()
  })

  it('falls back once: a failed CheerpJ retry reports the failure', async () => {
    const { engine, workers, fallbacks, errors } = harness(policy(), release(), [
      { stages: [] },
      { stages: [] },
    ])

    expect(await engine.createMatch('a', 'b', 7).catch((error: unknown) => error)).toHaveProperty(
      'message',
      'start failed',
    )

    expect(workers.map((worker) => worker.url)).toEqual([WASM_URL, CHEERPJ_URL])
    expect(fallbacks()).toHaveLength(1)
    expect(errors()).toHaveLength(1)
    engine.dispose()
  })

  it('keeps CheerpJ for the rest of the page session after a fallback', async () => {
    const runtimes = policy()
    const first = harness(runtimes, release(), [{ stages: [] }])
    await first.engine.createMatch('a', 'b', 7)
    first.engine.dispose()

    const next = harness(runtimes)
    await next.engine.createMatch('a', 'b', 7)

    expect(next.workers.map((worker) => worker.url)).toEqual([CHEERPJ_URL])
    expect(runtimes.select(release()).runtime).toBe('cheerpj')
    next.engine.dispose()
  })

  it('does not treat a deck rejection as a Wasm failure', async () => {
    const runtimes = policy()
    const { engine, workers, fallbacks } = harness(runtimes)
    await engine.createMatch('a', 'b', 7)
    workers[0]!.rejectNextStart = true

    expect(await engine.createMatch('a', 'b', 7).catch((error: unknown) => error)).toBeInstanceOf(
      BrowserDeckRejected,
    )
    await engine.createMatch('a', 'b', 7)

    expect(workers.map((worker) => worker.url)).toEqual([WASM_URL])
    expect(fallbacks()).toEqual([])
    expect(runtimes.select(release()).runtime).toBe('wasm')
    engine.dispose()
  })

  it('never falls back from a forced Wasm runtime', async () => {
    const runtimes = policy({ share: 0, forced: 'wasm' })
    const { engine, workers, fallbacks, errors } = harness(runtimes, release(), [{ stages: [] }])

    expect(await engine.createMatch('a', 'b', 7).catch((error: unknown) => error)).toHaveProperty(
      'message',
      'start failed',
    )

    expect(workers.map((worker) => worker.url)).toEqual([WASM_URL])
    expect(fallbacks()).toEqual([])
    expect(errors()).toHaveLength(1)
    engine.dispose()
  })

  it('switches new engines to CheerpJ after the second Wasm failure in a match', async () => {
    const runtimes = policy()
    const { engine, workers, events, fallbacks, errors } = harness(runtimes)
    const failMatch = async (worker: FakeWorker) => {
      worker.emit('match-error', JSON.stringify(['m', 'engine fault']))
      await new Promise((resolve) => setTimeout(resolve, 5))
    }
    await engine.createMatch('a', 'b', 7, 'constructed', 'm')
    await failMatch(workers[0]!)

    expect(errors()).toHaveLength(1)
    expect(fallbacks()).toEqual([])
    expect(runtimes.select(release()).runtime).toBe('wasm')

    // The recovery or next game runs on a fresh Wasm worker; its failure is the second.
    await engine.createMatch('a', 'b', 7, 'constructed', 'm')
    await failMatch(workers[1]!)

    expect(workers.map((worker) => worker.url)).toEqual([WASM_URL, WASM_URL])
    expect(errors()).toHaveLength(2)
    expect(fallbacks()).toEqual([{ from: 'wasm', to: 'cheerpj', stage: 'match' }])
    await engine.createMatch('a', 'b', 7, 'constructed', 'm')
    expect(workers.at(-1)!.url).toBe(CHEERPJ_URL)
    // Each worker reports its selection as it is created.
    expect(
      events.filter((event) => event.event === 'runtime-selected').map((event) => event.data),
    ).toEqual([
      { runtime: 'wasm', reason: 'rollout', wasmShare: 100, device: 'desktop' },
      { runtime: 'wasm', reason: 'rollout', wasmShare: 100, device: 'desktop' },
      { runtime: 'cheerpj', reason: 'fallback', wasmShare: 100, device: 'desktop' },
    ])
    engine.dispose()
  })
})

describe('per-runtime engine limits', () => {
  it('limits AI decisions on Wasm only, and passes the limit with each match start', async () => {
    expect(ENGINE_RUNTIMES.wasm.aiTimeoutSeconds).toBe(15)
    expect(ENGINE_RUNTIMES.cheerpj.aiTimeoutSeconds).toBeUndefined()
    for (const runtime of ['wasm', 'cheerpj'] as const) {
      const { engine, workers } = harness(policy({ share: runtime === 'wasm' ? 100 : 0 }))
      await engine.createMatch('a', 'b', 7, 'constructed', 'm')
      const start = workers.at(-1)!.commands.find((command) => command.type === 'start')!
      expect(start['aiTimeoutSeconds']).toBe(ENGINE_RUNTIMES[runtime].aiTimeoutSeconds)
      expect('aiTimeoutSeconds' in start).toBe(runtime === 'wasm')
      engine.dispose()
    }
  })

  /** A hung Wasm start fed download bytes until `feedMs`; answers when it fell back, from its start. */
  async function fallbackAfter(feedMs: number) {
    const runtimes = policy({
      descriptors: {
        wasm: { initializationTimeoutMs: 200, initializationCeilingMs: 2_000 },
        cheerpj: { initializationTimeoutMs: 5_000 },
      },
    })
    const { engine, workers, fallbacks } = harness(runtimes, release(), ['hang'])
    const launch = engine.createMatch('a', 'b', 7, 'constructed', 'm')
    const startedAt = performance.now()
    while (fallbacks().length === 0) {
      await new Promise((resolve) => setTimeout(resolve, 50))
      if (performance.now() - startedAt < feedMs) {
        workers[0]!.emit('download-progress', { bytes: 1 })
      }
    }
    const elapsed = performance.now() - startedAt
    await launch
    expect(fallbacks()).toEqual([{ from: 'wasm', to: 'cheerpj', stage: 'module-compile' }])
    engine.dispose()
    return elapsed
  }

  // Wide margins: a 200 ms deadline kept alive by 50 ms pulses survives a loaded runner.
  it('lets a Wasm module download run past three deadlines, then falls back at the deadline', async () => {
    // Bytes for 1 s, past 3 × 200 ms, the default ceiling; then the 200 ms deadline applies.
    const elapsed = await fallbackAfter(1_000)
    expect(elapsed).toBeGreaterThanOrEqual(1_000)
    expect(elapsed).toBeLessThan(1_700)
  })

  it('stops stretching a Wasm start at its ceiling', async () => {
    const elapsed = await fallbackAfter(Infinity)
    expect(elapsed).toBeGreaterThanOrEqual(1_990)
    expect(elapsed).toBeLessThan(3_500)
  })
})
