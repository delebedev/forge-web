import type { Step } from './gre-accumulator'
import { hasNewStackAbility, presentationDuration, presentationHints } from './presentation-policy'

/** A change of seat gets a readable beat even when the engine has already reached cleanup. */
export const TURN_HANDOFF_MS = 1000
const MAX_PENDING_BEATS = 8

type Displayed = { step: Step; previous?: Step; newTurn: boolean }
type Beat = Displayed & { ms: number }

/** Keep the handoff, draw and opening opposing play in order across bursts of empty phase updates. */
export class TurnHandoffs {
  active: Displayed | undefined
  private pending: Beat[] = []

  get waiting(): boolean {
    return this.pending.length > 0
  }

  /** The existing clock is finishing this frame. Keep it drawable if a burst evicts it. */
  finishCurrent(step: Step, previous?: Step): void {
    this.active = { step, previous, newTurn: false }
  }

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
    const next = this.pending.shift()
    this.active = next
    return next
  }

  reset(): void {
    this.active = undefined
    this.pending = []
  }
}
