import { afterEach, expect, test } from 'bun:test'
import {
  setAnalyticsAccountId,
  syncAnalyticsIdentity,
  trackGameComplete,
  trackGameFirstAction,
  trackGameStart,
  trackBrowserLifecycle,
  trackGameRecovery,
  trackGameResume,
  trackEngineUnsupported,
  trackLogin,
  trackDeckDeleted,
  trackSetupAction,
} from './analytics'
import { telemetry, UmamiTelemetrySink, type TelemetrySink } from './telemetry'

type AnalyticsEvent = { name: string; data?: Record<string, string | number | boolean> }
type AnalyticsCapture = { events: AnalyticsEvent[]; identities: string[] }

test('a table exit has ordinary identity but not the shared stored game id', () => {
  const { events } = captureAnalytics()
  setAnalyticsAccountId('public-account')
  trackBrowserLifecycle(
    'page-exit',
    {
      execution: 'browser',
      tableRole: 'host',
      tableSize: 4,
      matchId: 'stored-game',
      attemptId: 'private-page-attempt',
      gameType: 'commander',
    },
    { via: 'pagehide', waitingOn: 'engine', idleMs: 61_000 },
  )
  expect(events.at(-1)?.data).toMatchObject({
    table_role: 'host',
    table_size: 4,
    stage: 'page-exit',
  })
  const data = events.at(-1)?.data
  expect(data).toHaveProperty('account_id', 'public-account')
  expect(data).not.toHaveProperty('deck_id')
  expect(data).not.toHaveProperty('stored_match_id')
})

let restoreWindow: (() => void) | null = null

afterEach(() => {
  telemetry.setSink(new UmamiTelemetrySink())
  setAnalyticsAccountId(null)
  restoreWindow?.()
  restoreWindow = null
})

function captureAnalytics(smoke = false): AnalyticsCapture {
  const events: AnalyticsEvent[] = []
  const identities: string[] = []
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      sessionStorage: { getItem: () => (smoke ? 'true' : null) },
      umami: {
        track: (name: string, data?: Record<string, string | number | boolean>) =>
          events.push({ name, data }),
        identify: (id: string) => identities.push(id),
      },
    },
  })
  restoreWindow = () => {
    if (previousWindow) {
      Object.defineProperty(globalThis, 'window', previousWindow)
    } else {
      Reflect.deleteProperty(globalThis, 'window')
    }
  }
  return { events, identities }
}

test('challenge telemetry uses the production Umami adapter with primitive funnel data', () => {
  const { events } = captureAnalytics()

  telemetry.track('challenge_first_action', 'challenge-7', { actionType: 12 })
  telemetry.track('challenge_solved', 'challenge-7', { result: 'win' })

  expect(events).toHaveLength(2)
  expect(events[0]?.name).toBe('challenge-first-action')
  expect(events[0]?.data).toMatchObject({ challengeId: 'challenge-7', actionType: 12 })
  expect(events[1]?.name).toBe('challenge-solved')
  expect(events[1]?.data).toMatchObject({ challengeId: 'challenge-7', result: 'win' })
  expect(events[0]?.data).not.toHaveProperty('card')
  expect(events[0]?.data).toHaveProperty('release')
  expect(events[0]?.data).toHaveProperty('rollout')
})

test('solo game events carry the table size through the production analytics adapter', () => {
  const { events } = captureAnalytics()
  for (const tableSize of [2, 4]) {
    const match = { gameType: 'commander', tableSize }
    trackGameStart({ ...match, mode: 'play' })
    trackGameFirstAction({ ...match, actionType: 1 })
    trackGameComplete({ ...match, mode: 'play', result: 'win', puzzle: false })
    expect(events.splice(0).map((event) => [event.name, event.data?.['table_size']])).toEqual([
      ['game-start', tableSize],
      ['game-first-action', tableSize],
      ['game-complete', tableSize],
    ])
  }
})

test.each(['commander-2hg', 'commander-archenemy'] as const)(
  'solo setup sends the choice and start under %s',
  (format) => {
    const { events } = captureAnalytics()
    for (const action of ['change-table', 'start'] as const) {
      trackSetupAction(action, { format, players: 4 })
    }
    expect(events).toMatchObject([
      { name: 'setup-action', data: { action: 'change-table', format, players: 4 } },
      { name: 'setup-action', data: { action: 'start', format, players: 4 } },
    ])
  },
)

test('Constructed starts and results identify only a built-in computer deck', () => {
  const { events } = captureAnalytics()
  const match = { mode: 'play' as const, gameType: 'constructed', deckId: 'player-deck' }
  const opponentPreconId = 'precon:Equipment'
  trackGameStart({ ...match, opponentPreconId })
  trackGameComplete({ ...match, opponentPreconId, result: 'win', puzzle: false })
  trackGameStart({ ...match, opponentPreconId: 'pasted:example' })
  expect(events.map(({ data }) => data?.['opponent_deck_id'])).toEqual([
    opponentPreconId,
    opponentPreconId,
    undefined,
  ])
  expect(events[0]?.data?.['deck_id']).toBe('player-deck')
})

test('custom events add smoke attribution and never surface Umami failures', () => {
  const { events } = captureAnalytics(true)
  trackGameStart({
    mode: 'play',
    gameType: 'constructed',
    format: 'constructed',
    statsId: 'stats-1',
  })

  expect(events[0]?.data).toMatchObject({
    traffic: 'smoke',
    mode: 'play',
    gameType: 'constructed',
    match_id: 'stats-1',
  })

  const throwingSink: TelemetrySink = {
    emit: () => {
      throw new Error('telemetry unavailable')
    },
  }
  telemetry.setSink(throwingSink)
  expect(() => telemetry.track('challenge_opened', 'challenge-7')).not.toThrow()
})

test('account changes replace native identity and custom event attribution', () => {
  const { events, identities } = captureAnalytics()

  setAnalyticsAccountId('account-1')
  trackGameStart({ mode: 'play', gameType: 'constructed' })
  setAnalyticsAccountId('account-2')
  setAnalyticsAccountId(null)
  trackGameStart({ mode: 'play', gameType: 'constructed' })

  expect(identities).toEqual(['account-1', 'account-2', ''])
  expect(events[0]?.data).toMatchObject({ account_id: 'account-1' })
  expect(events[1]?.data).not.toHaveProperty('account_id')
})

test('identity syncs when the tracker becomes available after session restore', () => {
  const identities: string[] = []
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { sessionStorage: { getItem: () => null } },
  })
  restoreWindow = () => {
    if (previousWindow) {
      Object.defineProperty(globalThis, 'window', previousWindow)
    } else {
      Reflect.deleteProperty(globalThis, 'window')
    }
  }

  setAnalyticsAccountId('restored-account')
  window.umami = {
    track: () => undefined,
    identify: (id: string) => {
      identities.push(id)
    },
  }
  syncAnalyticsIdentity()

  expect(identities).toEqual(['restored-account'])
})

test('rejected tracker requests stay optional', async () => {
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      sessionStorage: { getItem: () => null },
      umami: {
        track: () => Promise.reject(new Error('blocked')),
        identify: () => Promise.reject(new Error('blocked')),
      },
    },
  })
  restoreWindow = () => {
    if (previousWindow) {
      Object.defineProperty(globalThis, 'window', previousWindow)
    } else {
      Reflect.deleteProperty(globalThis, 'window')
    }
  }

  setAnalyticsAccountId('account-1')
  trackGameStart({ mode: 'play', gameType: 'constructed' })
  await Bun.sleep(0)
})

test('browser lifecycle joins attempt, match, account, format, and build identities', () => {
  const { events } = captureAnalytics(true)

  trackBrowserLifecycle(
    'match-started',
    {
      execution: 'browser',
      accountId: 'account-1',
      attemptId: 'attempt-1',
      matchId: 'browser-1',
      statsId: 'stats-1',
      gameType: 'commander',
      deckId: 'deck-1',
      frontendBuild: 'frontend-1',
      engineBuild: 'engine-1',
    },
    { durationMs: 3210, cold: true },
  )

  expect(events).toEqual([
    {
      name: 'browser-lifecycle',
      data: expect.objectContaining({
        traffic: 'smoke',
        execution: 'browser',
        account_id: 'account-1',
        attempt_id: 'attempt-1',
        match_id: 'stats-1',
        gameType: 'commander',
        format: 'commander',
        deck_id: 'deck-1',
        frontend_build: 'frontend-1',
        engine_build: 'engine-1',
        stage: 'match-started',
        duration_ms: 3210,
        cold: true,
      }),
    },
  ])
  expect(events[0]!.data).not.toHaveProperty('engine_runtime')
})

test('a successful login says whether it created the account', () => {
  const { events } = captureAnalytics()

  trackLogin({ method: 'email-code', success: true, newAccount: true })
  trackLogin({ method: 'email-code', success: false, reason: 'invalid-code' })

  expect(events.map(({ data }) => data?.['new_account'])).toEqual([true, undefined])
})

test('a page exit carries how it left and where the match stood, tagged like every event', () => {
  const { events } = captureAnalytics(true)

  trackBrowserLifecycle(
    'page-exit',
    {
      execution: 'browser',
      attemptId: 'attempt-1',
      matchId: 'browser-1',
      statsId: 'stats-1',
      gameType: 'constructed',
    },
    {
      via: 'hidden',
      turn: 4,
      hadFirstAction: false,
      waitingOn: 'engine',
      idleMs: 30_000,
      hiddenMs: 120,
      hidden: true,
    },
  )

  expect(events).toEqual([
    {
      name: 'browser-lifecycle',
      data: expect.objectContaining({
        traffic: 'smoke',
        attempt_id: 'attempt-1',
        match_id: 'stats-1',
        stage: 'page-exit',
        via: 'hidden',
        turn: 4,
        had_first_action: false,
        waiting_on: 'engine',
        idle_ms: 30_000,
        hidden_ms: 120,
        hidden: true,
      }),
    },
  ])
})

test('board weight goes out as flat counts on the game end and the busy wait', () => {
  const { events } = captureAnalytics(true)
  const board = {
    peakPermanents: 264,
    peakTokens: 230,
    peakOwnPermanents: 250,
    peakOwnTokens: 228,
    maxWaitMs: 41_000,
    slowWaits: 3,
  }
  const context = {
    execution: 'browser',
    attemptId: 'attempt-1',
    matchId: 'browser-1',
    gameType: 'commander',
  } as const

  trackGameComplete({ ...context, mode: 'play', result: 'win', puzzle: false, board })
  trackBrowserLifecycle('failed', context, { reason: 'progress', board })
  trackBrowserLifecycle('busy-wait', context, { durationMs: 20_000, permanents: 120, tokens: 90 })

  const weight = {
    peak_permanents: 264,
    peak_tokens: 230,
    peak_own_permanents: 250,
    peak_own_tokens: 228,
    max_wait_ms: 41_000,
    slow_waits: 3,
  }
  expect(events[0]?.data).toMatchObject(weight)
  expect(events[1]?.data).toMatchObject({ stage: 'failed', ...weight })
  expect(events[2]?.data).toMatchObject({ stage: 'busy-wait', permanents: 120, tokens: 90 })
  expect(events[2]?.data).not.toHaveProperty('peak_permanents')
})

test('a failed recovery names why its replay failed', () => {
  const { events } = captureAnalytics(true)

  trackGameRecovery(
    'failed',
    { execution: 'browser', attemptId: 'attempt-2', matchId: 'browser-2', gameType: 'commander' },
    1234.4,
    'decision-differs',
  )

  expect(events[0]).toMatchObject({
    name: 'game-recovery',
    data: { outcome: 'failed', duration_ms: 1234, reason: 'decision-differs' },
  })
})

test('a failed reopening names the match size, how far it got and the saved request', () => {
  const { events } = captureAnalytics(true)
  const context = {
    execution: 'browser' as const,
    attemptId: 'attempt-2',
    matchId: 'browser-2',
    gameType: 'commander' as const,
  }
  const decision = { found: 'absent' as const, request: 'GroupReq' }

  trackGameRecovery('failed', context, 1, 'decision-differs', undefined, undefined, decision)
  trackGameResume('failed', context, {
    reason: 'decision-differs',
    decision,
    players: 4,
    boardObjects: 90,
    reopened: 2,
    pageDied: true,
    step: 'replay',
    inputsDone: 7,
    inputsTotal: 18,
    sinceMoveMs: 812.6,
    hidden: false,
    hiddenMs: 200,
  })

  const request = { saved_request: 'absent', request_type: 'GroupReq' }
  expect(events[0]?.data).toMatchObject(request)
  expect(events[1]?.data).toMatchObject({
    ...request,
    players: 4,
    board_objects: 90,
    reopened: 2,
    page_died: true,
    step: 'replay',
    inputs_done: 7,
    inputs_total: 18,
    since_move_ms: 813,
    hidden: false,
    hidden_ms: 200,
  })
})

test('browser lifecycle marks an attempt on its automatic restart', () => {
  const { events } = captureAnalytics(true)
  const context = {
    execution: 'browser' as const,
    attemptId: 'attempt-1',
    matchId: 'browser-1',
    gameType: 'constructed' as const,
  }

  trackBrowserLifecycle('attempt', context, {})
  trackBrowserLifecycle('match-started', { ...context, autoRetry: true }, {})

  expect(events.map((event) => event.data)).toEqual([
    expect.not.objectContaining({ auto_retry: expect.anything() }),
    expect.objectContaining({ stage: 'match-started', auto_retry: 1 }),
  ])
})

test('browser lifecycle carries bounded failure provenance', () => {
  const { events } = captureAnalytics(true)

  trackBrowserLifecycle(
    'failed',
    {
      execution: 'browser',
      attemptId: 'attempt-1',
      matchId: 'browser-1',
      gameType: 'constructed',
    },
    {
      reason: 'catalog',
      operation: 'metadata',
      kind: 'timeout',
      lastStage: 'catalog-ready',
      commandPhase: 'execution',
      queueDurationMs: 17,
      timerLatenessMs: 2,
      heartbeatState: 'responsive',
      exception: 'RuntimeError',
      crash: 'RuntimeError: table N is full',
      recoveryReason: 'decision-differs',
    },
  )

  expect(events[0]?.data).toMatchObject({
    stage: 'failed',
    reason: 'catalog',
    operation: 'metadata',
    kind: 'timeout',
    last_stage: 'catalog-ready',
    command_phase: 'execution',
    command_queue_ms: 17,
    command_timer_lateness_ms: 2,
    heartbeat_state: 'responsive',
    exception: 'RuntimeError',
    crash: 'RuntimeError: table N is full',
    recovery_reason: 'decision-differs',
  })
})

test('an unsupported browser names the missing capability and the device class', () => {
  const { events } = captureAnalytics(true)
  trackEngineUnsupported({ capability: 'wasm-gc', device: 'desktop' })
  expect(events).toEqual([
    {
      name: 'engine-unsupported',
      data: expect.objectContaining({ capability: 'wasm-gc', device_class: 'desktop' }),
    },
  ])
})

test('a failed start names its stage, the deadline that fired and the bytes received', () => {
  const { events } = captureAnalytics(true)
  trackBrowserLifecycle(
    'failed',
    {
      execution: 'browser',
      attemptId: 'attempt-1',
      matchId: 'browser-1',
      gameType: 'constructed',
    },
    {
      reason: 'runtime',
      operation: 'initialize',
      kind: 'timeout',
      failedStage: 'module-compile',
      commandDeadline: 'ceiling',
      downloadedBytes: 12_345,
      downloadIdleMs: 900,
    },
  )
  expect(events[0]!.data).toMatchObject({
    stage: 'failed',
    failed_stage: 'module-compile',
    command_deadline: 'ceiling',
    downloaded_bytes: 12_345,
    download_idle_ms: 900,
  })
})

test('runtime-ready carries how long the browser compiled the engine module', () => {
  const { events } = captureAnalytics(true)
  trackBrowserLifecycle(
    'runtime-ready',
    {
      execution: 'browser',
      attemptId: 'attempt-1',
      matchId: 'browser-1',
      statsId: 'stats-1',
      gameType: 'commander',
    },
    { durationMs: 140_000, compileMs: 131_250 },
  )
  expect(events[0]!.data).toMatchObject({
    stage: 'runtime-ready',
    duration_ms: 140_000,
    compile_ms: 131_250,
  })
})

test('every custom event carries the browser and OS, not the user agent', () => {
  const { events } = captureAnalytics()
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      userAgent:
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.3 Safari/605.1.15',
    },
  })
  try {
    trackGameStart({ mode: 'play', gameType: 'constructed' })
    trackBrowserLifecycle('attempt', {
      execution: 'browser',
      attemptId: 'attempt-1',
      matchId: 'match-1',
      gameType: 'constructed',
    })
    trackDeckDeleted('deck-1')
  } finally {
    if (previous) {
      Object.defineProperty(globalThis, 'navigator', previous)
    } else {
      Reflect.deleteProperty(globalThis, 'navigator')
    }
  }
  expect(events).toHaveLength(3)
  for (const event of events) {
    expect(event.data).toMatchObject({
      browser_family: 'Safari',
      browser_version: '18',
      os_family: 'macOS',
      os_version: '10.15',
    })
    expect(JSON.stringify(event.data)).not.toContain('AppleWebKit')
  }
})
