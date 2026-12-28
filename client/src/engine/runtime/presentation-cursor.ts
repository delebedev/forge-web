import { StepRing, type GameState, type Step, type StepFacts } from '@engine/state/gre-accumulator'
import { PresentationQueue } from '@engine/state/presentation-queue'
import { passAction } from '@engine/state/gre-legal-actions'
import { stackEntryCount } from '@engine/state/gre-zone-queries'
import {
  NO_DWELL,
  HUMAN_DWELL,
  COLLAPSE_AFTER_STEPS,
  hasNewStackAbility,
  presentationHints,
  type DwellPolicy,
} from '@engine/state/presentation-policy'
import type { GreFrameBatch } from './gre-frame-source'

type Context = { state: GameState; prompt: boolean; live: boolean; privateMatch: boolean }
type ReplayBeat = { step: Step; previous?: Step; offset: number; ms: number }

/** Owns the displayed position. The fold and dispatch always run at the head. */
export class PresentationCursor {
  private readonly steps = new StepRing()
  private readonly presentationQueue = new PresentationQueue()
  navigating = false
  private shownSeq: number | null = null
  private dwell = NO_DWELL
  private holdTimer: ReturnType<typeof setTimeout> | null = null
  private replayBeats: ReplayBeat[] = []
  private replay?: {
    pending: ReplayBeat[]
    remaining: number
    deadline: number
    show: (offset?: number) => void
  }

  private readonly context: () => Context
  private readonly publish: () => void

  constructor(context: () => Context, publish: () => void) {
    this.context = context
    this.publish = publish
  }

  reset() {
    this.navigating = false
    this.steps.reset()
    this.snapPresentationToLive()
    this.shownSeq = null
  }

  setPolicy(policy: DwellPolicy) {
    this.dwell = policy
    if (policy === NO_DWELL) {
      const replay = this.replay
      this.snapPresentationToLive()
      replay?.show()
    }
  }

  append(state: GameState, facts: StepFacts, delivery: GreFrameBatch['delivery'], offset: number) {
    const previous = this.steps.live
    const step = this.steps.push(state, state.annotations, facts)
    if (step.full) {
      this.snapPresentationToLive()
    } else if (!delivery) {
      this.observe(previous, step)
    } else if (delivery !== 'navigate') {
      this.recordReplay(previous, step, offset)
    }
    return step
  }

  get hasCombat() {
    return this.presentationQueue.hasCombat
  }

  interrupt(request: {
    response: boolean
    choice: boolean
    priority: boolean
    enteringSource?: number
  }) {
    if (request.response) {
      this.snapPresentationToLive()
      return
    }
    if (this.presentationQueue.active) {
      if (
        request.choice &&
        !(
          request.enteringSource &&
          this.presentationQueue.finishCastBeforeTargeting(request.enteringSource)
        )
      ) {
        this.snapPresentationToLive()
      }
    } else if ((this.context().prompt || request.priority) && !this.presentingStackAbility()) {
      this.snapPresentationToLive()
    }
  }

  frame() {
    const seq = this.shownSeq
    if (seq == null) {
      return
    }
    const index = this.steps.all.findIndex((entry) => entry.seq === seq)
    const displayed = this.presentationQueue.displayed(this.steps.live)
    const step = displayed?.step ?? this.steps.all[index]
    if (!step || step.full) {
      return
    }
    return {
      step,
      previous: displayed ? displayed.previous : this.steps.all[index - 1],
      seq,
      lagging: seq !== this.steps.live?.seq || this.holdingPresentation(),
      turnHandoff: displayed?.newTurn,
      contact: displayed?.contact,
    }
  }

  // Retain just the readable pairs from one automatic arrival. Even one
  // arrival can evict its opening from the fixed-size diagnostics ring.
  private recordReplay(previous: Step | null, step: Step, offset: number) {
    // Only a live player can be waiting for a response.
    const ms = this.dwell.dwellFor(
      step.decisionPending && step.stackAbility ? { ...step, decisionPending: false } : step,
    )
    if (ms) {
      this.replayBeats.push({ step, previous: previous ?? undefined, offset, ms })
    }
  }

  finishArrival(delivery: GreFrameBatch['delivery']) {
    this.navigating = delivery === 'navigate'
    if (!delivery) {
      return
    }
    const first = this.replayBeats.shift()
    if (delivery === 'navigate' || !first) {
      this.snapPresentationToLive()
      return
    }
    this.replay = { pending: this.replayBeats, remaining: 0, deadline: 0, show: delivery.show }
    this.replayBeats = []
    this.displayReplay(first)
  }

  private displayReplay(beat: ReplayBeat) {
    if (!this.replay) {
      return
    }
    this.presentationQueue.finishCurrent(beat.step, beat.previous)
    this.shownSeq = beat.step.seq
    this.replay.show(beat.offset)
    this.replay.remaining = beat.ms
    this.pause(false)
  }

  pause(paused: boolean) {
    const replay = this.replay
    if (!replay) {
      return
    }
    if (paused && this.holdTimer) {
      clearTimeout(this.holdTimer)
      this.holdTimer = null
      replay.remaining = Math.max(0, replay.deadline - performance.now())
    } else if (!paused && !this.holdTimer) {
      replay.deadline = performance.now() + replay.remaining
      this.holdTimer = setTimeout(() => {
        this.holdTimer = null
        const next = replay.pending.shift()
        if (next) {
          this.displayReplay(next)
        } else {
          this.snapPresentationToLive()
          replay.show()
        }
        this.publish()
      }, replay.remaining)
    }
  }

  /** The state the board draws: the cursor's step, or the newest if it is level. */
  shownState(): GameState {
    if (this.presentationQueue.active) {
      return this.presentationQueue.active.step.state
    }
    if (this.shownSeq == null) {
      return this.context().state
    }
    const step = this.steps.all.find((entry) => entry.seq === this.shownSeq)
    return step?.state ?? this.context().state
  }

  holdingPresentation(): boolean {
    return !!this.presentationQueue.active || this.presentingStackAbility()
  }

  private presentingStackAbility(): boolean {
    if (!this.holdTimer || this.shownSeq == null) {
      return false
    }
    const step = this.steps.all.find((entry) => entry.seq === this.shownSeq)
    return step != null && hasNewStackAbility(step)
  }

  private observe(previousStep: Step | null, step: Step) {
    const { state, live, privateMatch } = this.context()
    const oldest = this.steps.all[0]
    const terminalCombat =
      state.gameOver && presentationHints(step).some((hint) => hint.combatSourceId)
    const hidden = globalThis.document?.hidden
    if (
      this.presentationQueue.active &&
      (hidden || (state.gameOver && !terminalCombat && !this.presentationQueue.hasCombat))
    ) {
      this.snapPresentationToLive()
    } else if (
      previousStep &&
      !step.full &&
      live &&
      !privateMatch &&
      (!state.gameOver || terminalCombat) &&
      !hidden &&
      this.dwell === HUMAN_DWELL
    ) {
      this.presentationQueue.observe(previousStep, step)
      if (this.presentationQueue.waiting && !this.presentationQueue.active) {
        const index = this.steps.all.findIndex((entry) => entry.seq === this.shownSeq)
        const held = this.steps.all[index]
        if (this.holdTimer && held) {
          this.presentationQueue.finishCurrent(held, this.steps.all[index - 1])
        } else {
          this.playNextBeat()
        }
      }
    }
    if (
      !this.presentationQueue.active &&
      this.shownSeq != null &&
      oldest &&
      this.shownSeq < oldest.seq
    ) {
      this.shownSeq = oldest.seq
    }
    if (
      live &&
      hasNewStackAbility(step) &&
      this.dwell.dwellFor(step) > 0 &&
      !this.holdingPresentation()
    ) {
      if (this.holdTimer) {
        clearTimeout(this.holdTimer)
      }
      this.holdTimer = null
      this.shownSeq = step.seq - 1
    }
    this.advancePresentation()
  }

  private advancePresentation(): void {
    // Only unpaced readers can run ahead here. Replay has its own arrival boundary.
    const arrived = this.steps.live
    if (
      arrived &&
      this.context().live === false &&
      !this.presentingStackAbility() &&
      this.steps.backlogFrom(this.shownSeq) > COLLAPSE_AFTER_STEPS
    ) {
      if (this.holdTimer) {
        clearTimeout(this.holdTimer)
      }
      this.holdTimer = null
      this.shownSeq = arrived.seq

      return
    }

    if (this.holdTimer) {
      return
    }
    for (;;) {
      const live = this.steps.live
      if (!live || this.shownSeq === live.seq) {
        return
      }

      const next = this.steps.after(this.shownSeq)
      if (!next) {
        return
      }
      this.shownSeq = next.seq

      const hold = this.dwell.dwellFor(next)
      if (hold <= 0) {
        continue
      }

      const stackAbility = hasNewStackAbility(next)
      this.holdTimer = setTimeout(() => {
        this.holdTimer = null
        if (this.presentationQueue.waiting && this.playNextBeat()) {
          this.publish()
          return
        }
        const nextAbility = stackAbility
          ? this.steps.all.find((step) => step.seq > next.seq && hasNewStackAbility(step))
          : undefined
        if (nextAbility) {
          this.shownSeq = nextAbility.seq - 1
          this.advancePresentation()
        } else if (
          stackAbility &&
          (this.context().prompt || this.context().state.actions.length > 0)
        ) {
          this.snapPresentationToLive()
        } else {
          this.advancePresentation()
        }
        this.publish()
      }, hold)
      return
    }
  }

  private playNextBeat(): boolean {
    const beat = this.presentationQueue.next()
    if (!beat) {
      return false
    }
    if (this.holdTimer) {
      clearTimeout(this.holdTimer)
    }
    this.shownSeq = beat.step.seq

    const live = this.steps.live
    if (
      live &&
      !this.context().prompt &&
      passAction(this.context().state.actions) &&
      !stackEntryCount(this.context().state.tables) &&
      this.presentationQueue.releaseResolution(live)
    ) {
      this.shownSeq = live.seq
      this.holdTimer = null
      return true
    }
    this.holdTimer = setTimeout(() => {
      this.holdTimer = null
      if (globalThis.document?.hidden) {
        this.snapPresentationToLive()
      } else if (!this.playNextBeat()) {
        if (this.context().prompt || this.context().state.actions.length) {
          this.snapPresentationToLive()
        } else {
          this.advancePresentation()
        }
      }
      this.publish()
    }, beat.ms)
    return true
  }

  snapPresentationToLive(): void {
    this.replayBeats = []
    this.replay = undefined
    this.presentationQueue.reset()
    if (this.holdTimer) {
      clearTimeout(this.holdTimer)
    }
    this.holdTimer = null
    const live = this.steps.live
    if (live) {
      this.shownSeq = live.seq
    }
  }
}
