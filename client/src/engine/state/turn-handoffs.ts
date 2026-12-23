import type { Step } from './gre-accumulator'
import { hasNewStackAbility, presentationDuration, presentationHints } from './presentation-policy'

/** A change of seat gets a readable beat even when the engine has already reached cleanup. */
export const TURN_HANDOFF_MS = 1000
const MAX_PENDING_BEATS = 8

type Beat = { step: Step; previous: Step; ms: number; newTurn: boolean }

/** Keep the handoff, draw and opening opposing play in order across bursts of empty phase updates. */
export class TurnHandoffs {
  active: Beat | undefined
  private pending: Beat[] = []

  observe(previous: Step, step: Step): void {
    const turn = step.state.turn
    if (!turn.turnNumber || step.full) {
      return
    }
    const newTurn = turn.turnNumber !== previous.state.turn.turnNumber
    if (!newTurn && !this.active) {
      return
    }
    // Phase changes frequently outnumber actual plays. Keep the same semantic timing
    // as the cursor for draws, plays, abilities and results during a handoff.
    const hints = presentationHints(step)
    if (
      !newTurn &&
      !hasNewStackAbility(step) &&
      !hints.some((hint) => hint.kind !== 'turn' && hint.kind !== 'tap')
    ) {
      return
    }
    const ms = newTurn ? TURN_HANDOFF_MS : presentationDuration(step, hints)
    // Retain a bounded passage. A backgrounded or exceptionally long autonomous game must catch up.
    if (this.pending.length >= MAX_PENDING_BEATS) {
      if (!newTurn) {
        return
      }
      const expendable = this.pending.findIndex((beat) => !beat.newTurn)
      this.pending.splice(Math.max(0, expendable), 1)
    }
    this.pending.push({ step, previous, ms, newTurn })
  }

  next(): Beat | undefined {
    this.active = this.pending.shift()
    return this.active
  }

  reset(): void {
    this.active = undefined
    this.pending = []
  }
}
