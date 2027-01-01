import type { BrowserFailureStage } from '@shared/observability/analytics'
import { browserFields, gameHealth } from '../runtime/game-health'
import type { BrowserCommandTimeout } from './browser-command-tracker'
import { BrowserEngineFailure } from './browser-diagnostics'

type HeartbeatState = 'pending' | 'responsive' | 'not-started'
type Play = 'advanced' | 'stopped' | 'unobserved'
const OBSERVATION_MS = 60_000

export function commandDelay(timeout: BrowserCommandTimeout, heartbeatState: HeartbeatState) {
  const { commandId, phase, deadline, queueDurationMs, timerLatenessMs } = timeout
  return {
    commandId,
    commandPhase: phase,
    commandDeadline: deadline,
    queueDurationMs,
    timerLatenessMs,
    heartbeatState,
  }
}

/** One anonymous outcome per match. Heartbeats aren't evidence that the board went on. */
export class CatalogTimeout {
  private observed?: string
  private publish?: (play: Play) => void
  cancelSupported = false
  unanswered?: number

  expire(
    worker: Worker | null,
    lastStage: BrowserFailureStage,
    detail: ReturnType<typeof commandDelay>,
  ): BrowserEngineFailure {
    if (detail.commandPhase === 'execution') {
      this.unanswered = detail.commandId
    } else {
      this.cancel(worker, detail.commandId)
    }
    return new BrowserEngineFailure('The browser catalog lookup did not answer in time.', {
      ...detail,
      category: 'catalog',
      operation: 'metadata',
      kind: 'timeout',
      lastStage,
    })
  }

  observe(matchId: string, role: 'solo' | 'host', error: unknown) {
    if (
      this.observed === matchId ||
      !(error instanceof BrowserEngineFailure) ||
      error.diagnostic.kind !== 'timeout' ||
      error.diagnostic.operation !== 'metadata'
    ) {
      return
    }
    const { commandPhase, heartbeatState } = error.diagnostic
    this.finish('unobserved')
    this.observed = matchId
    const lookupPhase =
      commandPhase === 'execution' ? 'started' : this.cancelSupported ? 'queued' : 'unknown'
    const timer = setTimeout(() => this.finish('unobserved'), OBSERVATION_MS)
    this.publish = (play) => {
      clearTimeout(timer)
      queueMicrotask(() => {
        gameHealth.send({
          event: 'game.catalog-timeout',
          ...browserFields(),
          role,
          lookup_phase: lookupPhase,
          heartbeat: heartbeatState ?? 'not-started',
          play,
        })
      })
    }
  }

  advance(matchId: string | undefined) {
    if (matchId === this.observed) {
      this.finish('advanced')
    }
  }

  finish(play: Play) {
    const publish = this.publish
    this.publish = undefined
    publish?.(play)
  }

  private cancel(worker: Worker | null, commandId: number) {
    if (this.cancelSupported) {
      try {
        worker?.postMessage({ type: 'metadata-cancel', id: commandId })
      } catch {
        // The worker's normal liveness checks still own a worker that died.
      }
    }
  }
}
