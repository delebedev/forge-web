import type { Step } from './gre-accumulator'
import { hasNewStackAbility, HUMAN_DWELL, presentationHints } from './presentation-policy'

/** A change of seat gets a readable beat even when the engine has already reached cleanup. */
export const TURN_HANDOFF_MS = 1000

type Beat = { step: Step; previous: Step; ms: number }

/** Keep the handoff, draw and opening opposing play in order across bursts of empty phase updates. */
export class TurnHandoffs {
  active: Beat | undefined
  private pending: Beat[] = []

  observe(previous: Step, step: Step): void {
    const turn = step.state.turn
    if (!turn.turnNumber || step.full || step.decisionPending) {
      return
    }
    const newTurn = turn.turnNumber !== previous.state.turn.turnNumber
    if (!newTurn && !this.active) {
      return
    }
    // Phase changes frequently outnumber actual plays. Keep the same semantic timing
    // as the cursor for draws, plays, abilities and results during a handoff.
    if (
      !newTurn &&
      !hasNewStackAbility(step) &&
      !presentationHints(step).some((hint) => hint.kind !== 'turn' && hint.kind !== 'tap')
    ) {
      return
    }
    const ms = newTurn ? TURN_HANDOFF_MS : HUMAN_DWELL.dwellFor(step)
    // Retain a bounded passage. A backgrounded or exceptionally long autonomous game must catch up.
    if (this.pending.length < 8 || newTurn) {
      if (this.pending.length >= 8) {
        this.pending.shift()
      }
      this.pending.push({ step, previous, ms })
    }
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
