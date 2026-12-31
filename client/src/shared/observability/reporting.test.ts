import { describe, expect, spyOn, test } from 'bun:test'
import type { BrowserFailureDiagnostic } from './analytics'
import * as Sentry from '@sentry/react'
import { featureGates } from '@shared/release/feature-gates'
import {
  ReportBudget,
  reportBrowserFailure,
  reportDiagnostic,
  reportGreFailure,
  setReportingContext,
  sanitizeReportingEvent,
} from './reporting'

describe('reporting event sanitization', () => {
  test('keeps opaque user and safe request metadata while removing private fields', () => {
    const event = sanitizeReportingEvent({
      type: undefined,
      request: {
        method: 'POST',
        url: 'https://forge.example.test/api/courses/result?playerId=private',
        data: { deck: 'private' },
        cookies: { session: 'private' },
        headers: { Authorization: 'private' },
        query_string: 'playerId=private',
      },
      user: { id: 'player-id', email: 'player@example.test', ip_address: '127.0.0.1' },
      extra: { body: 'private' },
      breadcrumbs: [
        {
          category: 'http',
          data: { body: 'private' },
          level: 'error',
          message: 'request failed',
          timestamp: 1,
          type: 'http',
        },
      ],
    })

    expect(event.user).toEqual({ id: 'player-id' })
    expect(event.extra).toBeUndefined()
    expect(event.request).toEqual({
      method: 'POST',
      url: 'https://forge.example.test/api/courses/result',
    })
    expect(event.breadcrumbs).toEqual([
      {
        category: 'http',
        level: 'error',
        message: 'request failed',
        timestamp: 1,
        type: 'http',
      },
    ])
  })
})

test('allowlists and bounds failure context without retaining payloads', () => {
  const event = sanitizeReportingEvent({
    type: undefined,
    contexts: {
      browser_failure: {
        runtime: 'available',
        runtimeVersion: '4.3',
        commands: Array.from({ length: 100 }, (_, id) => ({
          id,
          operation: 'send',
          event: 'start',
          atMs: id,
          payload: 'secret',
          deck: 'secret',
        })),
        heapUsed: 123,
        threads: [
          {
            role: 'receive',
            state: 'WAITING',
            stack: ['leyline.match.ActionPerformer.perform', 'private text with spaces'],
          },
        ],
        secret: 'secret',
      },
    },
  })
  const snapshot = event.contexts!['browser_failure']!
  expect(snapshot['commands']).toHaveLength(32)
  expect(snapshot['heapUsed']).toBe(123)
  expect(snapshot['runtimeVersion']).toBe('4.3')
  expect(JSON.stringify(snapshot)).not.toContain('secret')
  expect(JSON.stringify(snapshot)).not.toContain('private text')
})

test('failure details enrich one report per attempt and retain the page budget', () => {
  const reports: ReturnType<ReturnType<typeof Sentry.getCurrentScope>['getScopeData']>[] = []
  const capture = spyOn(Sentry, 'captureException').mockImplementation(() => {
    reports.push(Sentry.getCurrentScope().getScopeData())
    return 'test-event'
  })
  try {
    const error =
      new Error(`java.lang.IllegalStateException: Card projection failed: grpId=42 field=colors value=1
Caused by: java.lang.ArithmeticException
    at example.Messages.forNumber(Unknown Source)`)
    const diagnostic = {
      category: 'runtime',
      operation: 'send',
      kind: 'engine-error',
      lastStage: 'match-started',
      recoveryReason: 'decision-request-missing',
      commandDeadline: 'idle',
      downloadedBytes: 2048,
      downloadIdleMs: 61_000,
      snapshot: { runtime: 'available', runtimeVersion: '4.3', commands: [] },
    } satisfies BrowserFailureDiagnostic
    const context = {
      execution: 'browser',
      attemptId: 'first',
      matchId: 'test-match',
      gameType: 'constructed',
    } as const
    const budget = new ReportBudget()
    expect(reports).toHaveLength(0)
    reportBrowserFailure(
      error,
      diagnostic,
      context,
      {
        match_id: 'test-match',
        execution: 'browser',
        replay_state: 'failed',
        replay_ack_seq: 7,
        replay_failure: 'http',
        replay_http_status: 503,
      },
      budget,
    )
    reportBrowserFailure(error, diagnostic, context, undefined, budget)
    expect(reports).toHaveLength(1)
    // The attempt's automatic restart reports its own failure, once.
    const restart = { ...context, autoRetry: true }
    reportBrowserFailure(error, diagnostic, restart, undefined, budget)
    reportBrowserFailure(error, diagnostic, restart, undefined, budget)
    expect(reports).toHaveLength(2)
    expect(reports[1]!.tags['auto_retry']).toBe(1)
    expect(reports[0]!.fingerprint).toContain('java.lang.ArithmeticException')
    expect(reports[0]!.tags['runtime_loader_version']).toBe('4.3')
    expect(reports[0]!.tags).not.toHaveProperty('engine_runtime')
    expect(reports[0]!.tags).toMatchObject({
      replay_state: 'failed',
      replay_ack_seq: 7,
      replay_failure: 'http',
      replay_http_status: 503,
      command_deadline: 'idle',
      downloaded_bytes: 2048,
      download_idle_ms: 61_000,
      failure_recovery_reason: 'decision-request-missing',
    })
    expect(reports[0]!.contexts['browser_failure_cause']).toMatchObject({
      projection: { grpId: 42, field: 'colors', value: 1 },
    })
    // The page budget of three is spent: the restart's report counts against it.
    for (const attemptId of ['second', 'third', 'fourth']) {
      reportBrowserFailure(error, diagnostic, { ...context, attemptId }, undefined, budget)
    }
    expect(reports).toHaveLength(3)
  } finally {
    capture.mockRestore()
  }
})

test('generic errors retain capture-time match context and exit clears the reporting scope', () => {
  setReportingContext({
    match_id: 'first',
    execution: 'browser',
    engine_build: 'engine-build',
  })
  try {
    const firstEvent = {
      type: undefined,
      tags: { ...Sentry.getIsolationScope().getScopeData().tags },
    }
    expect(firstEvent.tags).toMatchObject({
      match_id: 'first',
      execution: 'browser',
      engine_build: 'engine-build',
    })
    setReportingContext({ match_id: 'second', execution: 'browser' })
    expect(Sentry.getIsolationScope().getScopeData().tags).toMatchObject({
      match_id: 'second',
      execution: 'browser',
    })
    expect(Sentry.getIsolationScope().getScopeData().tags['engine_build']).toBeUndefined()
    expect(sanitizeReportingEvent(firstEvent).tags?.['match_id']).toBe('first')
    setReportingContext(undefined)
    expect(Sentry.getIsolationScope().getScopeData().tags['match_id']).toBeUndefined()
  } finally {
    setReportingContext(undefined)
  }
})

test('gameplay diagnostics retain the original cause once without inventing a transport stack', () => {
  const capture = spyOn(Sentry, 'captureException').mockReturnValue('event')
  const message = spyOn(Sentry, 'captureMessage').mockReturnValue('message')
  try {
    const error = new TypeError('Cannot apply frame')
    const context = { phase: 'apply', execution: 'browser', matchId: 'match' } as const
    const budget = new ReportBudget()
    const report: typeof reportDiagnostic = (cause, text, tags) =>
      reportDiagnostic(cause, text, tags, budget)
    reportGreFailure(error, context, report)
    reportGreFailure(error, context, report)
    expect(capture).toHaveBeenCalledTimes(1)
    expect(capture.mock.calls[0]?.[0]).toBe(error)
    reportGreFailure(undefined, { ...context, phase: 'transport', execution: 'browser' }, report)
    expect(capture).toHaveBeenCalledTimes(1)
    expect(message).toHaveBeenCalledTimes(1)
  } finally {
    capture.mockRestore()
    message.mockRestore()
  }
})

test('late reports for a retired match cannot borrow replacement match versions', () => {
  setReportingContext({
    match_id: 'new',
    execution: 'browser',
    engine_build: 'new-engine',
    replay_state: 'acknowledged',
    replay_ack_seq: 99,
  })
  let tags: Record<string, unknown> = {}
  const capture = spyOn(Sentry, 'captureMessage').mockImplementation(() => {
    tags = {
      ...Sentry.getIsolationScope().getScopeData().tags,
      ...Sentry.getCurrentScope().getScopeData().tags,
    }
    return 'event'
  })
  try {
    const budget = new ReportBudget()
    reportGreFailure(
      undefined,
      { phase: 'transport', execution: 'browser', matchId: 'old' },
      (cause, text, tags) => reportDiagnostic(cause, text, tags, budget),
    )
    expect(tags['match_id']).toBe('old')
    expect(tags['engine_build']).toBeUndefined()
    expect(tags['replay_ack_seq']).toBeUndefined()
  } finally {
    capture.mockRestore()
    setReportingContext(undefined)
  }
})

test('an error report carries the session traffic, so operator sessions can be told from players', () => {
  const page = (href: string) => {
    const stored = new Map<string, string>()
    return {
      location: { href },
      sessionStorage: {
        getItem: (key: string) => stored.get(key) ?? null,
        setItem: (key: string, value: string) => void stored.set(key, value),
      },
    }
  }

  const smoke = sanitizeReportingEvent(
    { type: undefined, message: 'Worker failed during puzzle', tags: { match_id: 'match' } },
    page('https://forgeweb.app/challenge/growth-curve-v1?traffic=smoke'),
  )
  expect(smoke.tags).toMatchObject({ match_id: 'match', traffic: 'smoke' })

  const player = sanitizeReportingEvent(
    { type: undefined },
    page('https://forgeweb.app/challenge/growth-curve-v1'),
  )
  expect(player.tags).toMatchObject({ traffic: 'production' })
})

test('every error report carries the browser and OS, not the user agent', () => {
  using _gates = spyOn(featureGates, 'tags').mockReturnValue({})
  const userAgent =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1'
  const event = sanitizeReportingEvent(
    {
      type: undefined,
      exception: { values: [{ type: 'TypeError', value: 'undefined is not an object' }] },
      tags: { match_id: 'match' },
      request: { url: 'https://forgeweb.app/play/game', headers: { 'User-Agent': userAgent } },
    },
    undefined,
    userAgent,
  )
  expect(event.tags).toEqual({
    match_id: 'match',
    traffic: 'production',
    browser_family: 'Safari',
    browser_version: '18',
    os_family: 'iOS',
    os_version: '18.2',
  })
  expect(JSON.stringify(event)).not.toContain('AppleWebKit')
})
