import type { Step } from './gre-accumulator'
import {
  COMBAT_MS,
  CASUALTY_MS,
  CONTACT_MS,
  hasNewStackAbility,
  presentationDuration,
  presentationHints,
} from './presentation-policy'

/** A change of seat gets a readable beat even when the engine has already reached cleanup. */
export const TURN_HANDOFF_MS = 1000
const MAX_PENDING_BEATS = 8

export type CombatContact = { seq: number; sources: number[] }
type Displayed = {
  step: Step
  previous?: Step
  newTurn: boolean
  contact?: CombatContact
  combat?: true
}
type Beat = Displayed & { ms: number }

/** Keep a short passage intact when ordinary priority arrives in the same burst. */
export class PresentationQueue {
  active: Displayed | undefined
  private pending: Beat[] = []
  private result?: { live: Step; frame: Displayed }

  /** Once a solo cast has resolved the player can already play the next
   * card. Keep its motion cues for this publication without gating input. */
  releaseResolution(live: Step): boolean {
    const frame = this.active
    if (
      !frame ||
      this.waiting ||
      frame.newTurn ||
      frame.contact ||
      frame.step.state.turn.activeSeatId !== live.state.viewerSeatId ||
      !presentationHints(frame.step).some((h) => h.kind === 'resolve')
    ) {
      return false
    }
    this.result = { live, frame }
    this.active = undefined
    return true
  }

  displayed(live: Step | null): Displayed | undefined {
    return this.active ?? (this.result?.live === live ? this.result?.frame : undefined)
  }

  get waiting(): boolean {
    return this.pending.length > 0
  }

  get hasCombat(): boolean {
    return !!this.active?.combat || this.pending.some((beat) => beat.combat)
  }

  /** A permanent can enter and ask for its trigger's targets in the same
   * update. Finish only the cast already in flight, then go straight to
   * that prompt. A response or an unrelated choice still interrupts. */
  finishCastBeforeTargeting(sourceId: number): boolean {
    const current = this.active?.step
    const next = this.pending[0]?.step
    if (!current || !next || this.pending.length !== 1 || !hasNewStackAbility(next)) {
      return false
    }
    const parent = next.state.tables.objects.get(sourceId)?.parentId
    if (
      !parent ||
      !presentationHints(current).some((h) => h.kind === 'cast' && h.affectedIds.includes(parent))
    ) {
      return false
    }
    this.pending.length = 0
    return true
  }

  /** The existing clock is finishing this frame. Keep it drawable if a burst evicts it. */
  finishCurrent(step: Step, previous?: Step): void {
    this.active = { step, previous, newTurn: false }
  }

  observe(previous: Step, step: Step): void {
    this.result = undefined
    const turn = step.state.turn
    if (!turn.turnNumber || step.full) {
      return
    }
    const newTurn = turn.turnNumber !== previous.state.turn.turnNumber
    const hints = presentationHints(step)
    const sources = hints.flatMap((h) => (h.combatSourceId ? [h.combatSourceId] : []))
    // Freeze the last declared pairs before damage removes either participant.
    // Keep the two halves together, even near the backlog limit.
    if (sources.length && this.pending.length <= MAX_PENDING_BEATS - 2) {
      this.pending.push(
        {
          step: previous,
          contact: { seq: step.seq, sources },
          newTurn: false,
          ms: CONTACT_MS,
          combat: true,
        },
        {
          step,
          previous,
          newTurn,
          combat: true,
          ms: Math.max(
            hints.some((h) => h.kind === 'zone') ? CASUALTY_MS : COMBAT_MS - CONTACT_MS,
            presentationDuration(step, hints),
          ),
        },
      )
      return
    }
    // Even a free spell deserves a visible cast before its result. The
    // store interrupts this passage for a real choice or response window.
    const cast = hints.some((h) => h.kind === 'cast' || h.kind === 'targets')
    if (!newTurn && !this.active && !cast) {
      return
    }
    // Phase changes frequently outnumber actual plays. Keep the same semantic timing
    // as the cursor for draws, plays, abilities and results during a handoff.
    if (
      !newTurn &&
      !hasNewStackAbility(step) &&
      !hints.some((hint) => hint.kind !== 'turn' && hint.kind !== 'tap')
    ) {
      return
    }
    const duration = presentationDuration(step, hints)
    const ms = newTurn
      ? TURN_HANDOFF_MS
      : cast && turn.activeSeatId !== step.state.viewerSeatId
        ? Math.max(920, duration)
        : duration
    // Retain a bounded passage. A backgrounded or exceptionally long autonomous game must catch up.
    if (this.pending.length >= MAX_PENDING_BEATS) {
      if (!newTurn) {
        return
      }
      const expendable = this.pending.findIndex(
        (beat, i) => !beat.newTurn && !beat.contact && !this.pending[i - 1]?.contact,
      )
      if (expendable < 0 && this.pending.some((beat) => beat.contact)) {
        return
      }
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
    this.result = undefined
    this.active = undefined
    this.pending = []
  }
}
