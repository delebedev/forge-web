import {
  MAX_HEALTH_MS,
  type HostRestoreReason,
  type TableTraceMessage,
} from '@contract/game-health'
import { BrowserEngineFailure } from './browser-diagnostics'

export class HostRestoreError extends Error {
  readonly reason: HostRestoreReason

  constructor(reason: HostRestoreReason, message: string) {
    super(message)
    this.reason = reason
  }
}

export type HostRestoreFacts = Pick<
  TableTraceMessage,
  | 'restore_step'
  | 'restore_path'
  | 'engine_copy'
  | 'copy_reason'
  | 'load_ms'
  | 'replay_ms'
  | 'duration_ms'
  | 'saved_decision_reached'
>

const ms = (value: number) => Math.min(MAX_HEALTH_MS, Math.max(0, Math.round(value)))

export function hostRestoreReason(
  error: unknown,
  step: HostRestoreFacts['restore_step'],
): HostRestoreReason {
  if (error instanceof HostRestoreError) {
    return error.reason
  }
  if (error instanceof BrowserEngineFailure) {
    return step === 'replay' && error.diagnostic.kind === 'timeout'
      ? 'replay-timeout'
      : 'engine-failed'
  }
  return step === 'save' ? 'load-failed' : step === 'start' ? 'engine-failed' : 'replay-threw'
}

/** Observe the existing waits; don't start another command or extend a deadline. */
export class HostRestoreProgress {
  private readonly onIdentity: (matchId: string) => void
  private readonly started = performance.now()
  private loadingAt?: number
  private loaded?: number
  private rebuildingAt?: number
  private step: HostRestoreFacts['restore_step'] = 'save'
  private path?: HostRestoreFacts['restore_path']
  private copy?: HostRestoreFacts['engine_copy']
  private copyReason?: HostRestoreReason
  private reached?: true
  failure?: HostRestoreReason

  constructor(identify: (matchId: string) => void) {
    this.onIdentity = identify
  }

  identify(matchId: string) {
    try {
      this.onIdentity(matchId)
    } catch {
      // Being unable to trace a save must not stop it from reopening.
    }
  }

  async load(ready: () => Promise<void>) {
    const start = (this.loadingAt = performance.now())
    this.step = 'start'
    try {
      await ready()
      if (this.rebuildingAt !== undefined) {
        this.step = 'replay'
      }
    } finally {
      this.loaded = (this.loaded ?? 0) + performance.now() - start
      this.loadingAt = undefined
    }
  }

  rebuild() {
    this.rebuildingAt = performance.now() - (this.loaded ?? 0)
    this.step = 'replay'
  }

  copying() {
    this.path = 'copy'
  }

  replaying(copy: HostRestoreFacts['engine_copy'], why?: HostRestoreReason) {
    this.path = 'replay'
    this.copy = copy
    this.copyReason = why
  }

  verified(decision: boolean) {
    if (decision) {
      this.reached = true
    }
    if (this.path === 'copy') {
      this.copy = 'used'
    }
  }

  failed(error: unknown) {
    this.failure = hostRestoreReason(error, this.step)
  }

  snapshot(): HostRestoreFacts {
    const now = performance.now()
    const load = (this.loaded ?? 0) + (this.loadingAt === undefined ? 0 : now - this.loadingAt)
    return {
      restore_step: this.step,
      restore_path: this.path,
      engine_copy: this.copy,
      copy_reason: this.copyReason,
      load_ms: this.loaded !== undefined || this.loadingAt !== undefined ? ms(load) : undefined,
      replay_ms: this.rebuildingAt === undefined ? undefined : ms(now - this.rebuildingAt - load),
      duration_ms: ms(now - this.started),
      saved_decision_reached: this.reached,
    }
  }
}
