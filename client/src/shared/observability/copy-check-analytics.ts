import { browserContextData, EVENTS, track, type BrowserAnalyticsContext } from './analytics'

/** What a copy of the engine came to after its game was over (docs/analytics.md, engine copies). */
export type CopyCheck = {
  outcome: 'same' | 'different' | 'failed' | 'skipped'
  /** What ended otherwise. */
  part?: string
  reason?: string
  durationMs?: number
  copyBytes?: number
  /** The player's messages after the copy. */
  inputs?: number
  tableSize?: number
}

export function trackCopyCheck(context: BrowserAnalyticsContext, check: CopyCheck): void {
  track(EVENTS.COPY_CHECK, {
    ...browserContextData(context),
    outcome: check.outcome,
    ...(check.part ? { part: check.part } : {}),
    ...(check.reason ? { reason: check.reason } : {}),
    ...(check.durationMs != null ? { duration_ms: Math.round(check.durationMs) } : {}),
    ...(check.copyBytes != null ? { copy_bytes: check.copyBytes } : {}),
    ...(check.inputs != null ? { inputs: check.inputs } : {}),
    ...(check.tableSize != null ? { table_size: check.tableSize } : {}),
  })
}
