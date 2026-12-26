import type { Piece } from '../meshes'
import { atmosphere, type EdgeLight } from './atmosphere'
import { Spread } from './groups'
import type { Pose } from '../layout'
import { regalia } from './regalia'

// One lifetime per board piece. Hand faces have their own CSS treatments.
export class CardEffects {
  offer?: EdgeLight
  private spread?: Spread
  private commander?: ReturnType<typeof regalia>
  private overlay?: ReturnType<typeof atmosphere>
  private shineAt?: number
  private counters?: string

  private readonly node: Piece
  constructor(node: Piece) {
    this.node = node
  }

  pose(pose: Pose, now: number, reduced: boolean, request: () => void, moving: boolean) {
    if (this.node.kind !== 'attachment' && !this.node.copies?.length) {
      return pose
    }
    this.spread ??= new Spread()
    return this.spread.pose(this.node, pose, now, reduced, request, moving)
  }

  get counterKey() {
    return this.counters ?? ''
  }

  sync(now: number, entering: boolean, place: number) {
    const { card, motion } = this.node
    const counters = card.counters?.map((c) => c.type + ':' + c.count).join() ?? ''
    if (!counters || card.tapped) {
      this.shineAt = undefined
    } else if (this.counters != null && counters !== this.counters) {
      this.shineAt = now
    }
    this.counters = counters

    if (!card.view.commander) {
      this.commander?.dispose()
      this.commander = undefined
    } else if (!this.commander) {
      // A trigger can replace the resolving spell before the arrival is observed.
      const impact = motion ? motion.start + (motion.duration ?? place) * 0.72 : now
      this.commander = regalia(this.node, entering ? impact : undefined)
    }
  }

  // Entrances use full frames. Return true for the board's slower idle cadence.
  draw(now: number, reduced: boolean, request: () => void) {
    const { card, motion, el, group } = this.node
    if (!group.visible) {
      return false
    }
    if (this.commander?.draw(now, reduced)) {
      request()
    }
    const paying = !!el.dataset['payCount']
    const age = this.shineAt == null ? 1 : Math.max(0, (now - this.shineAt) / 650)
    if (reduced || age >= 1) {
      this.shineAt = undefined
    }
    if (
      !this.overlay &&
      (this.offer ||
        card.phasedOut ||
        card.sick ||
        card.flying ||
        motion?.turn ||
        this.shineAt != null ||
        paying)
    ) {
      this.overlay = atmosphere(this.node)
    }
    return (
      this.overlay?.draw(
        now,
        reduced,
        paying,
        this.shineAt == null ? undefined : age,
        this.offer,
      ) ?? false
    )
  }

  finish() {
    this.commander?.finish()
    this.shineAt = undefined
  }

  dispose() {
    this.commander?.dispose()
    this.overlay?.dispose()
  }
}
