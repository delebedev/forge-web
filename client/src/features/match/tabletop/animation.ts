import type { Pose } from './layout'
import type { Piece } from './meshes'
import type { Gesture } from './gestures'
export type Motion = {
  start: number
  from: Pose
  to: Pose
  duration?: number
  turn?: boolean
  arrival?: boolean
  dealing?: boolean
  destination?: 'exile' | 'graveyard' | 'hand'
}
/**
 * A small drift around the raised resting pose of a flying card. It leaves the hit area stable and
 * never sinks below that pose, where the card would pass behind its own attachments.
 */
export function drift(base: Pose, now: number, id: number): Pose {
  const wave = Math.sin(now / 690 + id * 1.3)
  return { ...base, y: base.y - wave * 1.9, z: base.z + (1 + wave) * 2, pitch: wave * 0.025 }
}

// Open a little space at the thumb. Keep the original slots fixed for
// picking, so the neighbours moving out of the way cannot change the pick.
export function inHand(
  node: Piece,
  now: number,
  drag: Gesture | null,
  fan: Piece | undefined,
  rect: DOMRect,
  reduced: MediaQueryList,
  request: () => void,
): Pose {
  const { base, el } = node
  const held = drag ? drag.el === el : fan === node
  const dx = base.x - (fan?.base.x ?? drag?.slot ?? base.x)
  const offset = Math.sign(dx) * Math.max(0, 19 - Math.abs(dx) * 0.1)
  const yaw = base.yaw - Math.sign(dx) * 0.055
  const margin = (base.w * Math.cos(yaw) + base.h * Math.abs(Math.sin(yaw))) / 2 + 3
  // Project the upright face just inside the lower edge, even at the ends of a deep fan.
  const height = Math.min(392, Math.max(268, rect.height * 0.41))
  let target: Pose = base
  if (held && fan) {
    target = {
      ...base,
      // Keep the printed order at the right edge without moving the picking slots.
      x: node.handFace?.host.hasAttribute('data-paired')
        ? Math.min(base.x, rect.right - height * (base.w / base.h) * 1.6 - 12)
        : base.x,
      y: rect.bottom - height / 2 - 12,
      z: 118,
      yaw: 0,
      pitch: 0.24,
      fit: height / base.h / 1.11,
    }
  } else if (held && drag) {
    target = {
      x: Math.max(
        rect.left + base.w * 0.77,
        Math.min(rect.right - base.w * 0.77, drag.lift ? drag.x : base.x),
      ),
      y: drag.lift
        ? Math.max(rect.top + base.h * 0.8, drag.y - base.h * 0.63)
        : base.y - base.h * 0.57,
      z: 118,
      pitch: 0.24,
      yaw: 0,
      roll: drag.lift ? Math.max(-0.13, Math.min(0.13, (drag.x - base.x) / 700)) : base.yaw * 0.24,
      fit: drag.lift ? 1.14 : 1.32,
    }
  } else if (fan || drag?.hand) {
    target = {
      ...base,
      x: Math.max(rect.left + margin, Math.min(rect.right - margin, base.x + offset)),
      yaw,
    }
  }
  const last = node.lastFrame
  node.lastFrame = undefined
  if (reduced.matches || !node.current) {
    return target
  }
  const weight =
    1 -
    Math.exp(-Math.min(48, Math.max(1, now - (last ?? now - 16))) / (held && drag?.lift ? 16 : 34))
  const p: Pose = { ...base }
  for (const key of ['x', 'y', 'z', 'yaw', 'pitch', 'roll', 'fit'] as const) {
    const fallback = key === 'fit' ? 1 : 0
    const dest = target[key] ?? fallback
    const diff = dest - (node.current[key] ?? fallback)
    p[key] = dest
    if (Math.abs(diff) > (['x', 'y', 'z'].includes(key) ? 0.25 : 0.002)) {
      p[key] -= diff * (1 - weight)
      node.lastFrame = now
      request()
    }
  }
  return p
}

/** The `.tabletop-surface` measurements in `surface.css` (px and ms). Change them together. */
export const BOARD_DEFAULTS = { gap: 12, lift: 14, speed: 180, place: 210, deal: 310 }

/** A CSS time in ms. Minifiers may rewrite `180ms` as `.18s`; unset or unknown keeps `fallback`. */
export function cssTime(value: string, fallback: number) {
  const time = parseFloat(value)
  if (!Number.isFinite(time)) {
    return fallback
  }
  return /\ds$/.test(value.trim()) ? time * 1000 : time
}

export function interpolate(motion: Motion, now: number, speed: number) {
  const duration = motion.duration ?? speed
  // Without a usable duration, settle at once rather than produce a NaN pose.
  const t = duration > 0 ? Math.min(1, Math.max(0, (now - motion.start) / duration)) : 1
  const u = motion.dealing ? t * t * (3 - 2 * t) : 1 - (1 - t) ** 3
  const pose = { ...motion.to }
  for (const key of ['x', 'y', 'z', 'yaw', 'pitch', 'roll'] as const) {
    pose[key] = (motion.from[key] || 0) * (1 - u) + (motion.to[key] || 0) * u
  }
  pose.fit = (motion.from.fit ?? 1) * (1 - u) + (motion.to.fit ?? 1) * u
  if (motion.dealing) {
    const arc = Math.sin(t * Math.PI)
    pose.z += 42 * arc
    pose.pitch = (pose.pitch ?? 0) + 0.16 * arc
    pose.roll = (pose.roll ?? 0) - 0.07 * arc
    switch (motion.destination) {
      case 'exile':
        // Lift away and turn edge-on as the card leaves the battlefield.
        pose.y -= 68 * arc
        pose.roll += 1.45 * t
        pose.fit *= 1 - t * t
        break
      case 'graveyard':
        pose.y += 35 * arc
        pose.yaw += 0.45 * arc
        break
      case 'hand':
        pose.y -= 54 * arc
        pose.fit += 0.14 * arc
        break
    }
  }
  return { t, pose }
}
