import * as Sentry from '@sentry/react'
import type { ErrorEvent } from '@sentry/react'
import { responseSchemas } from '@contract/wire-schemas'
import {
  analyticsTraffic,
  type BrowserAnalyticsContext,
  type BrowserFailureDiagnostic,
  type TrafficPage,
} from './analytics'

import { browserFailureDetails } from './browser-failure-details'
import { browserEnvironment } from './browser-environment'
import { sanitizeBrowserFailureSnapshot } from './browser-failure-snapshot'
import { featureGates } from '../release/feature-gates'
import { isPositionPath, positionDocument, tableDocument } from './private-path'

const environment =
  import.meta.env['VITE_SENTRY_ENVIRONMENT']?.trim() ||
  (import.meta.env.PROD ? 'production' : 'development')
const release =
  import.meta.env['VITE_SENTRY_RELEASE']?.trim() ||
  (typeof __GIT_SHA__ === 'string' ? __GIT_SHA__ : 'dev')
const BROWSER_FAILURE_BUDGET = 3
const DIAGNOSTIC_REPORT_BUDGET = 10

/**
 * Report caps: three browser failures, one per attempt, and ten caught diagnostics, each
 * owned cause once. The module's instance is the page's budget; a reporter may hold its own,
 * as contained card faults do.
 */
export class ReportBudget {
  private browserFailures = 0
  private readonly browserAttempts = new Set<string>()
  private diagnostics = 0
  private readonly causes = new WeakSet<object>()

  takeBrowserFailure(attemptId: string): boolean {
    if (this.browserFailures >= BROWSER_FAILURE_BUDGET || this.browserAttempts.has(attemptId)) {
      return false
    }
    this.browserAttempts.add(attemptId)
    this.browserFailures++
    return true
  }

  takeDiagnostic(error: unknown): boolean {
    if (
      this.diagnostics >= DIAGNOSTIC_REPORT_BUDGET ||
      (error instanceof Error && this.causes.has(error))
    ) {
      return false
    }
    this.diagnostics++
    if (error instanceof Error) {
      this.causes.add(error)
    }
    return true
  }
}

const pageBudget = new ReportBudget()

export interface ReportingMatchContext {
  match_id: string
  execution: 'browser'
  frontend_build?: string
  engine_build?: string
  replay_state?: string
  replay_ack_seq?: number
  replay_failure?: string
  replay_http_status?: number
}

/** Update the scope before capture; delayed processing keeps the original event's match. */
export function setReportingContext(context: ReportingMatchContext | undefined): void {
  try {
    Sentry.setTags({
      match_id: context?.match_id,
      execution: context?.execution,
      frontend_build: context?.frontend_build,
      engine_build: context?.engine_build,
      replay_state: context?.replay_state,
      replay_ack_seq: context?.replay_ack_seq,
      replay_failure: context?.replay_failure,
      replay_http_status: context?.replay_http_status,
    })
  } catch {
    // Scope updates must never prevent runtime publication.
  }
}

/** Reports a gameplay frame failure through `report`, the page reporter by default. */
export function reportGreFailure(
  error: unknown,
  context: {
    phase: 'decode' | 'apply' | 'transport'
    execution: 'browser'
    matchId: string
  },
  report: typeof reportDiagnostic = reportDiagnostic,
): void {
  report(error, 'Gameplay frame failed', {
    failure_category: 'gameplay-frame',
    failure_phase: context.phase,
    execution: context.execution,
    match_id: context.matchId,
  })
}

/**
 * Additional caught failures share the page budget, unless a reporter passes its own, and retain
 * one copy of an owned cause.
 */
export function reportDiagnostic(
  error: unknown,
  message: string,
  tags: Record<string, string | number>,
  budget: ReportBudget = pageBudget,
): void {
  if (!budget.takeDiagnostic(error)) {
    return
  }
  try {
    Sentry.withScope((scope) => {
      if (
        tags['match_id'] &&
        tags['match_id'] !== Sentry.getIsolationScope().getScopeData().tags['match_id']
      ) {
        scope.setTags({
          engine_build: undefined,
          replay_state: undefined,
          replay_ack_seq: undefined,
          replay_failure: undefined,
          replay_http_status: undefined,
        })
      }
      scope.setTags(tags)
      if (error instanceof Error) {
        Sentry.captureException(error)
      } else {
        Sentry.captureMessage(message, 'warning')
      }
    })
  } catch {
    // Diagnostic delivery must never change gameplay or request handling.
  }
}

export function reportBrowserFailure(
  error: unknown,
  diagnostic: BrowserFailureDiagnostic,
  context: BrowserAnalyticsContext,
  replayContext?: ReportingMatchContext,
  budget: ReportBudget = pageBudget,
): void {
  // An automatic restart keeps its attempt, and its failures get their own report.
  if (!budget.takeBrowserFailure(`${context.attemptId}${context.autoRetry ? ':restart' : ''}`)) {
    return
  }
  try {
    Sentry.withScope((scope) => {
      const details = browserFailureDetails(error)
      scope.setFingerprint([
        'browser-engine',
        diagnostic.category,
        diagnostic.operation,
        diagnostic.kind,
        details.exceptionClass,
        details.failingFrame ?? 'unknown',
      ])
      scope.setTags({
        replay_state: replayContext?.replay_state,
        replay_ack_seq: replayContext?.replay_ack_seq,
        replay_failure: replayContext?.replay_failure,
        replay_http_status: replayContext?.replay_http_status,
        execution: 'browser',
        terminal_exception: details.exceptionClass,
        failing_frame: details.failingFrame ?? 'unknown',
        runtime_loader_version: diagnostic.snapshot?.runtimeVersion ?? 'unknown',
        failure_category: diagnostic.category,
        failure_operation: diagnostic.operation,
        failure_kind: diagnostic.kind,
        failure_stage: diagnostic.lastStage,
        command_id: diagnostic.commandId ?? -1,
        command_phase: diagnostic.commandPhase ?? 'unknown',
        command_deadline: diagnostic.commandDeadline,
        downloaded_bytes: diagnostic.downloadedBytes,
        download_idle_ms: diagnostic.downloadIdleMs,
        command_queue_ms: diagnostic.queueDurationMs ?? -1,
        command_timer_lateness_ms: diagnostic.timerLatenessMs ?? -1,
        heartbeat_state: diagnostic.heartbeatState ?? 'unknown',
        ai_timeouts: diagnostic.aiTimeouts,
        failure_recovery_reason: diagnostic.recoveryReason,
        attempt_id: context.attemptId,
        match_id: context.matchId,
        game_type: context.gameType,
        account_id: context.accountId ?? 'unknown',
        frontend_build: context.frontendBuild ?? 'unknown',
        engine_build: context.engineBuild ?? 'unknown',
        auto_retry: context.autoRetry ? 1 : undefined,
      })
      scope.setContext('browser_failure_cause', details)
      if (diagnostic.snapshot) {
        scope.setContext('browser_failure', diagnostic.snapshot)
      }
      Sentry.captureException(error instanceof Error ? error : new Error(String(error)))
    })
  } catch {
    /* Reporting is optional. */
  }
}
export function reportBootstrapFailure(error: unknown): void {
  try {
    Sentry.captureException(error instanceof Error ? error : new Error(String(error)))
  } catch {
    /* Reporting must not prevent the refresh control from appearing. */
  }
}

const API_OPERATIONS = new Set(['unknown', ...Object.keys(responseSchemas)])
const API_ROUTES = new Set([
  'unknown',
  ...Object.keys(responseSchemas).map((key) => key.split(' ')[1]!),
])
const DEBUG_ID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i

function tableAsset(value: string | undefined, origin: string): string | undefined {
  const file = value?.split(/[?#]/)[0]
  const prefix = `${origin}/assets/`
  return file?.startsWith(prefix) && /^[\w.-]+\.m?js$/.test(file.slice(prefix.length))
    ? file
    : undefined
}

function tableApiTags(tags: ErrorEvent['tags']): ErrorEvent['tags'] {
  const {
    failure_category: category,
    failure_phase: phase,
    api_operation: operation,
    api_route: route,
    http_status: status,
    backend_release: release,
  } = tags ?? {}
  if (category !== 'api-network' && category !== 'api-http' && category !== 'api-response') {
    return undefined
  }
  return {
    failure_category: category,
    failure_phase: phase === 'json' || phase === 'schema' ? phase : undefined,
    api_operation:
      typeof operation === 'string' && API_OPERATIONS.has(operation) ? operation : undefined,
    api_route: typeof route === 'string' && API_ROUTES.has(route) ? route : undefined,
    http_status:
      typeof status === 'number' && Number.isInteger(status) && status >= 100 && status <= 599
        ? status
        : undefined,
    backend_release:
      typeof release === 'string' && /^(?:[a-f0-9]{7,40}|unknown)$/.test(release)
        ? release
        : undefined,
  }
}

/** A table stays connected on other pages. Error text, breadcrumbs and request paths can contain player input. */
export function tableError(event: ErrorEvent, origin = location.origin): ErrorEvent {
  const images = event.debug_meta?.images?.flatMap((image) => {
    if (image.type !== 'sourcemap' || !DEBUG_ID.test(image.debug_id)) {
      return []
    }
    const file = tableAsset(image.code_file, origin)
    return file ? [{ type: image.type, debug_id: image.debug_id, code_file: file }] : []
  })
  return {
    type: undefined,
    event_id: event.event_id,
    timestamp: event.timestamp,
    level: event.level,
    release: event.release,
    environment: event.environment,
    platform: event.platform,
    ...(images?.length && { debug_meta: { images } }),
    tags: tableApiTags(event.tags),
    exception: {
      values: [
        {
          type: 'TableError',
          value: 'Error in a friends table document',
          stacktrace: {
            frames:
              event.exception?.values?.flatMap(
                (value) =>
                  value.stacktrace?.frames?.flatMap(({ filename, lineno, colno }) => {
                    const file = tableAsset(filename, origin)
                    return file ? [{ filename: file, lineno, colno }] : []
                  }) ?? [],
              ) ?? [],
          },
        },
      ],
    },
  }
}

/** Initialize browser error reporting without making it a gameplay dependency. */
export function initReporting(dsn = import.meta.env['VITE_SENTRY_DSN']?.trim()): void {
  if (positionDocument || !dsn) {
    return
  }

  try {
    Sentry.init({
      dsn,
      environment,
      release,
      // Our own origin forwards reports, so blockers of the third-party ingest do not drop them.
      tunnel: '/api/errors',
      sendDefaultPii: false,
      integrations: (integrations) => integrations.filter(({ name }) => name !== 'BrowserSession'),
      maxBreadcrumbs: 20,
      normalizeDepth: 6,
      beforeSend: (event) =>
        isPositionPath(location.pathname)
          ? null
          : sanitizeReportingEvent(tableDocument ? tableError(event) : event),
    })
  } catch {
    // A reporting configuration or transport failure must not stop the app.
  }
}

export function setReportingUser(playerId: string | null): void {
  Sentry.setUser(playerId ? { id: playerId } : null)
}

/**
 * Strips private fields from a report and tags it with the session's traffic and the browser and
 * OS (`browserEnvironment`), as analytics events are.
 */
export function sanitizeReportingEvent(
  event: ErrorEvent,
  page?: TrafficPage,
  userAgent?: string,
): ErrorEvent {
  event.tags = {
    ...event.tags,
    traffic: analyticsTraffic(page),
    ...browserEnvironment(userAgent),
    ...featureGates.tags(),
  }
  event.user = event.user?.id ? { id: event.user.id } : undefined
  delete event.extra
  if (event.contexts?.['browser_failure']) {
    event.contexts['browser_failure'] = sanitizeBrowserFailureSnapshot(
      event.contexts['browser_failure'],
    )
  }

  if (event.request) {
    const request: NonNullable<ErrorEvent['request']> = {}
    if (event.request.method) {
      request.method = event.request.method
    }
    if (event.request.url) {
      request.url = event.request.url.split(/[?#]/)[0]
    }
    event.request = request
  }

  if (event.breadcrumbs) {
    event.breadcrumbs = event.breadcrumbs.map(({ category, level, message, timestamp, type }) => ({
      category,
      level,
      message,
      timestamp,
      type,
    }))
  }

  return event
}
