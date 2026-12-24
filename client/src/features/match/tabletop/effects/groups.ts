import type { Mesh } from 'three'
import type { Piece } from '../meshes'
import type { Pose } from '../layout'

// The toggle controls the whole row. Keep the button out of the scrollable
// region and move it into the spare space beside the last visible card.
export function tuckToggle(row: HTMLElement, right: number, lane: DOMRect) {
  const button = row.parentElement?.querySelector<HTMLElement>(`[aria-controls="${row.id}"]`)
  if (!button || button.hidden) {
    return
  }
  const spare = row.hasAttribute('data-scroll') ? 0 : Math.max(0, lane.right - right - 5)
  button.style.setProperty('--tuck', -Math.floor(spare) + 'px')
}

/** Returns whether any card's preview opened or closed. */
export function previewGroups(field: HTMLElement) {
  const current =
    field.querySelector<HTMLElement>(
      ':is(.token-toggle,.pile-toggle,[data-piece]):focus-visible',
    ) ?? field.querySelector<HTMLElement>(':is(.token-toggle,.pile-toggle,[data-piece]):hover')
  const lane = current?.getAttribute('aria-controls')
  const host = current?.dataset['host'] ?? current?.dataset['id']
  let changed = false
  for (const el of field.querySelectorAll<HTMLElement>('[data-host],[data-pile-count]')) {
    const show = el.dataset['host']
      ? el.dataset['host'] === host
      : el === current || (!!lane && el.parentElement?.id === lane)
    changed ||= show !== el.hasAttribute('data-spread')
    el.toggleAttribute('data-spread', show)
  }
  return changed
}

/** Places copy `i` of a pile. `t` runs from 0 at rest to 1 while previewed. */
export function placeCopy(
  copy: Pick<Mesh, 'position' | 'rotation'>,
  land: boolean,
  i: number,
  t: number,
) {
  copy.position.set(-(land ? 0.13 : 0.065) * i, (0.035 + t * 0.046) * i, -1.5 * i)
  copy.rotation.z = -t * 0.108 * i
}

// Offsets live on the existing meshes. A preview never changes layout or
// creates additional hit targets for copies of the same card.
export class Spread {
  private amount = 0
  private last = 0
  private goal = 0

  pose(
    node: Pick<Piece, 'kind' | 'base' | 'copies'> & {
      el: Pick<HTMLElement, 'dataset' | 'hasAttribute'>
    },
    pose: Pose,
    now: number,
    reduced: boolean,
    request: () => void,
    moving = false,
  ) {
    // A motion starts from the raised pose, so the raise must not be added again.
    // It eases back in from the frame the motion ends.
    if (moving && node.kind === 'attachment') {
      this.amount = 0
      this.last = now
      return pose
    }
    const goal = Number(node.el.hasAttribute('data-spread'))
    if (goal !== this.goal) {
      this.goal = goal
      this.last = now
    }
    const step = reduced ? 1 : Math.min(1, Math.max(0, now - this.last) / 180)
    this.last = now
    this.amount += Math.sign(goal - this.amount) * Math.min(step, Math.abs(goal - this.amount))
    if (this.amount !== goal) {
      request()
    }
    const t = this.amount * this.amount * (3 - 2 * this.amount)
    if (node.kind === 'attachment') {
      const depth = Number(node.el.dataset['depth'])
      const rise = Math.min(45, depth * Math.min(18, node.base.h * 0.17))
      return { ...pose, y: pose.y - t * (rise + 4), yaw: pose.yaw + t * 0.025 }
    }
    node.copies?.forEach((copy, index) => placeCopy(copy, node.kind === 'land', index + 1, t))
    return pose
  }
}
