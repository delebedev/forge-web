import { type BrowserRecoveryReason, EVENTS, track } from './analytics'

type Stage =
  | 'available'
  | 'help'
  | 'final-board'
  | 'open'
  | 'ready'
  | 'empty'
  | 'failed'
  | 'navigate'
  | 'close'
  | 'practice-back'
  | 'practice-close'

export function reviewEvents(
  statsId: string | undefined,
  finished: boolean,
  entry?: 'timeline' | 'history' | 'menu' | 'result',
) {
  const context = {
    ...(statsId && { match_id: statsId }),
    phase: finished ? 'finished' : 'live',
    ...(entry && { entry }),
  }
  return {
    report(stage: Stage) {
      track(EVENTS.GAME_REVIEW, { ...context, stage })
    },
    practice(signal: AbortSignal, direct: boolean, turn: number) {
      const start = performance.now()
      const props = { ...context, turn, choice: direct ? 'selected' : 'previous' }
      track(EVENTS.GAME_REVIEW, { ...props, stage: 'practice-start' })
      let outcome: string | undefined
      let played = false
      function finish(
        result: 'ready' | 'cancelled' | 'timeout' | 'failed',
        reason?: BrowserRecoveryReason,
      ) {
        if (outcome) {
          return
        }
        outcome = result
        track(EVENTS.GAME_REVIEW, {
          ...props,
          ...(reason && { reason }),
          stage: 'practice-' + result,
          duration_ms: Math.round(performance.now() - start),
        })
      }
      signal.addEventListener('abort', () => finish('cancelled'), { once: true })
      return {
        finish,
        stopped() {
          if (outcome === 'ready' && !signal.aborted) {
            track(EVENTS.GAME_REVIEW, { ...props, stage: 'practice-stopped' })
          }
        },
        responseSent() {
          if (outcome === 'ready' && !signal.aborted && !played) {
            played = true
            track(EVENTS.GAME_REVIEW, { ...props, stage: 'practice-played' })
          }
        },
      }
    },
  }
}
