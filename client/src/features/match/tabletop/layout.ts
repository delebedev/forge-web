import { tuckToggle } from './effects/groups'
import type { Card } from './cards'
export type Arrival = { id: number; ability: boolean; start: number; duration: number }
export type Settings = {
  wide?: boolean
  shelf?: boolean
  sparsePuzzle?: boolean
  deal?: boolean
  front?: boolean
  outsideCount?: number
  arrival?: Arrival | null
  spread: number
}
export type Pose = {
  x: number
  y: number
  z: number
  yaw: number
  pitch?: number
  roll?: number
  fit?: number
}
export type Base = Pose & { w: number; h: number; exposed?: number; clipped?: boolean }

// Keep outside offers in a tight fold and give any spare room back to the hand.
function handSpacing(w: number, room: number, hand: number, side: number, spread: number) {
  const handSteps = Math.max(0, hand - 1)
  const sideSteps = Math.max(0, side - 1)
  const available = Math.max(0, room)
  const sideStep = Math.min(w / 3, w * spread, available / Math.max(1, handSteps + sideSteps))
  const step = Math.min(w * spread, (available - sideSteps * sideStep) / Math.max(1, handSteps))
  return { step, sideStep }
}

// The title edges share a circle. Tightening the spacing also reduces the
// angle between neighbours, so drawing a card never changes the stock size.
function desktopHand(lane: DOMRect, i: number, count: number, options: Settings): Base {
  const w = Math.min(lane.height * 1.3, lane.width * 0.22)
  const h = (w * 88) / 63
  const side = options.outsideCount ?? 0
  const hand = count - side
  const gap = hand && side ? w * 0.16 : 0
  const groups = Number(hand > 0) + Number(side > 0)
  const { step, sideStep } = handSpacing(
    w,
    lane.width - groups * w - gap,
    hand,
    side,
    options.spread,
  )
  const y = lane.bottom + h / 2 - Math.min(w * 0.75, lane.height - 18)
  const z = 22 + i * 4
  const pitch = 0.24
  if (i >= hand) {
    return {
      x: lane.right - w / 2 - (count - i - 1) * sideStep,
      y,
      w,
      h,
      z,
      pitch,
      yaw: 0,
      exposed: i < count - 1 ? sideStep / w : 1,
    }
  }
  // On very wide screens limit the drop at the ends of a full hand.
  const radius = Math.max(16 * w, ((hand - 1) * step) ** 2 / (2 * w))
  const halfAngle = ((hand - 1) * step) / (2 * radius)
  // Shift left only if the hand would overlap a card from another zone.
  const right = lane.right - (side ? w + (side - 1) * sideStep + gap : 0)
  const center = Math.min(lane.left + lane.width / 2, right - w / 2 - radius * Math.sin(halfAngle))
  const angle = ((i - (hand - 1) / 2) * step) / radius
  return {
    x: center + (radius - h / 2) * Math.sin(angle),
    y: y + (radius - h / 2) * (1 - Math.cos(angle)),
    w,
    h,
    z,
    pitch,
    yaw: -angle,
    exposed: i < hand - 1 ? step / w : 1,
  }
}

// Use the same stock for every battlefield miniature. The lanes set its
// scale. A land turns sideways on tap, keeping its printed proportions.
const miniatureHeight = 1.14

// A lane reserves space between the phone controls. Card dimensions, overlaps,
// hit testing and motion all live in the scene. CSS never transforms the meshes.
function pose(
  lane: DOMRect,
  kind: string,
  i: number,
  count: number,
  card: Card,
  options: Settings,
  choiceGap: number,
): Base {
  const x = lane.left + lane.width / 2
  const y = lane.top + lane.height / 2
  const n = i - (count - 1) / 2
  if (kind === 'hand' && options.deal && (options.wide || options.shelf) && options.front) {
    const w = Math.min(
      (lane.height * 63) / 88,
      (lane.width * 0.94 - choiceGap * (count - 1)) / count,
    )
    return { x: x + n * (w + choiceGap), y, w, h: (w * 88) / 63, z: 60, pitch: 0.24, yaw: 0 }
  }
  if (kind === 'hand' && options.deal) {
    const columns = Math.ceil(count / 2)
    const row = i < columns ? 0 : 1
    const column = i - row * columns - ((row ? count - columns : columns) - 1) / 2
    const h = Math.min(
      (lane.height - 2 * choiceGap) / 2,
      ((lane.width - (columns + 1) * choiceGap) * 88) / (63 * columns),
    )
    const w = (h * 63) / 88
    return {
      x: x + column * (w + choiceGap * 0.75),
      y: y + (row - 0.5) * (h + choiceGap),
      w,
      h,
      z: options.front ? 78 : 24,
      pitch: 0.24,
      yaw: 0,
    }
  }
  if (kind === 'hand' && options.shelf) {
    const side = options.outsideCount ?? 0
    const hand = count - side
    const gap = hand && side ? 12 : 0
    const groups = Number(hand > 0) + Number(side > 0)
    const w = Math.min(
      110,
      Math.max(93, lane.height * 1.43),
      lane.width / (groups + 0.36 * (count - groups) + 0.15),
    )
    const h = (w * 88) / 63
    const room = lane.width - groups * w - gap
    const { step, sideStep } = handSpacing(w, room, hand, side, 0.88)
    const right = lane.right - w / 2
    const inHand = i < hand
    const end = side ? right - w - gap - (side - 1) * sideStep : x + ((hand - 1) * step) / 2
    return {
      x: inHand ? end - (hand - i - 1) * step : right - (count - i - 1) * sideStep,
      y: lane.bottom - Math.min(lane.height - 4, w * 0.59) + h / 2,
      w,
      h,
      yaw: 0,
      pitch: 0.24,
      exposed: inHand ? (i < hand - 1 ? step / w : 1) : i < count - 1 ? sideStep / w : 1,
      z: 22 + i * 4,
    }
  }
  if (kind === 'hand' && options.wide) {
    return desktopHand(lane, i, count, options)
  }
  if (kind === 'hand') {
    const roomy = options.sparsePuzzle && count <= 3 && !options.outsideCount
    const h = Math.min(lane.height * 0.9, lane.width * (roomy ? 0.48 : count > 5 ? 0.303 : 0.34))
    const w = (h * 63) / 88
    const side = options.outsideCount ?? 0
    if (side) {
      // Same stock and scale as a hand card. Reserve one clear gap between
      // the two groups, then share the remaining width between overlaps.
      const hand = count - side
      const margin = 10
      const gap = 14
      const room = lane.width - 2 * margin - w - (hand ? w + gap : 0)
      const { step, sideStep } = handSpacing(w, room, hand, side, options.spread)
      const last = x + lane.width / 2 - margin - w / 2
      const pos = (i - (hand - 1) / 2) * Math.min(1, 6 / Math.max(1, hand - 1))
      if (i >= hand) {
        return {
          x: last - (count - i - 1) * sideStep,
          y,
          w,
          h,
          exposed: i < count - 1 ? sideStep / w : 1,
          yaw: 0,
          z: 24 + i * 4,
          pitch: 0.18,
        }
      }
      const right = last - (side - 1) * sideStep - w - gap
      return {
        x: right - (hand - i - 1) * step,
        y: y + pos * pos * 1.4,
        w,
        h,
        exposed: i < hand - 1 ? step / w : 1,
        yaw: -pos * 0.068,
        z: 22 + i * 4,
        pitch: 0.23,
      }
    }
    const step = Math.min(
      w * (roomy ? 1.06 : options.spread),
      (lane.width - w - (count > 5 ? 28 : 38)) / Math.max(1, count - 1),
    )
    const angle = n * Math.min(1, 6 / Math.max(1, count - 1))
    return {
      x: x + n * step,
      y: y + angle * angle * (count > 5 ? 1.45 : 3),
      w,
      h,
      exposed: i < count - 1 ? step / w : 1,
      yaw: -angle * (count > 5 ? 0.072 : 0.104),
      z: 22 + i * 4,
      pitch: 0.23,
    }
  }
  if (kind === 'land') {
    const w = Math.min(
      options.wide ? 70 : options.sparsePuzzle && count <= 4 ? 58 : 45,
      (lane.height * 0.8) / miniatureHeight,
      lane.width / (count + 0.5),
    )
    const h = w * miniatureHeight
    const spacing = Math.min(w * 1.35, (lane.width - w * 1.5) / Math.max(1, count - 1))
    return {
      x: x + n * spacing,
      y,
      w: card.tapped ? h : w,
      h: card.tapped ? w : h,
      yaw: card.tapped ? -0.07 : 0,
      z: card.tapped ? 2 + i * 1.5 : 15,
    }
  }
  const support = kind === 'support'
  if (support && card.face.layout === 'battle') {
    const w = Math.min((lane.width / count) * 0.95, lane.height * 1.29, 116)
    return { x: x + (n * lane.width) / count, y, w, h: w * 0.71, z: 4, yaw: 0 }
  }
  const ratio = miniatureHeight
  const gap = Math.min(
    support ? 5 : options.shelf ? 4 : lane.width * 0.014,
    lane.width / (count * 5),
  )
  const widthLimit = support
    ? 74
    : options.wide
      ? 148
      : lane.width * (options.sparsePuzzle && count <= 3 ? 0.29 : kind === 'blocker' ? 0.18 : 0.23)
  const usableWidth = lane.width * (options.shelf ? 0.975 : 0.95)
  const w = Math.min(
    widthLimit,
    (lane.height * 0.96) / ratio,
    (usableWidth - gap * (count - 1)) / count,
  )
  const fit = card.tapped ? 0.86 : 1
  return {
    x: x + n * (support ? lane.width / count : w + gap),
    y: card.flying ? y - Math.min(7, w * 0.065) : y,
    w: w * fit,
    h: w * ratio * fit,
    z: card.flying ? 34 : support ? 4 : 2,
    yaw: card.tapped ? (support ? -0.8 : -0.33) : 0,
  }
}

const STRIP = 0.36

/** The lane width that the cards a permanent holds in exile add to it, in cards. */
export const heldWidth = (card: Card) => Math.min(1, STRIP * (card.held?.length ?? 0))

function attachmentWidth(el: HTMLElement, wide = false) {
  if (el.matches('.selected') || (el.matches('.possible') && el.closest('[data-phase=target]'))) {
    return 0.62
  }
  return wide && !el.matches('.source,.possible') ? 0.21 : STRIP
}

// Attachments buy just a strip of lane width, more while selectable.
// Give the exposed strip its own DOM bounds for targeting, focus and arrows.
// The whole mesh stays underneath the host for a continuous card edge.
export function layoutRow(
  row: HTMLElement,
  lane: DOMRect,
  find: (id: number) => Card,
  options: Settings,
  gap: number,
) {
  const items = Array.from(
    row.querySelectorAll<HTMLElement>('button:is([data-piece],[data-choice])'),
    (el) => {
      const kind = el.dataset['piece'] || 'choice'
      const share = kind === 'attachment' ? attachmentWidth(el, options.wide) : 1
      return { el, kind, card: find(Number(el.dataset['id'])), share }
    },
  )
  // However many cards a permanent holds, they never take more room than it does.
  for (const item of items) {
    const host = item.el.dataset['heldBy']
    if (host) {
      const held = items.filter(({ el }) => el.dataset['heldBy'] === host).length
      item.share = Math.min(item.share, 1 / held)
    }
  }
  const count = items.reduce((n, item) => n + item.share, 0)
  // Keep crowded battlefield rows independently scrollable. The browser moves
  // the same buttons used by keyboard focus, touch, combat and the camera.
  const small = row.classList.contains('lands')
  // Let a narrow desktop fit eight creatures before it needs a scrolling lane.
  const podLane = options.shelf && row.closest('.opponent-field')
  const stride = podLane
    ? 36
    : small
      ? 48
      : options.wide
        ? Math.min(78, Math.max(64, lane.width / 8))
        : 62
  const overflow =
    (small || row.classList.contains('row')) &&
    count * stride > lane.width &&
    !row.closest('.tabletop-surface[inert]')
  row.toggleAttribute('data-scroll', overflow)
  const scroll = overflow ? row.scrollLeft : 0
  if (overflow) {
    const extent = count * stride
    row.style.setProperty('--thumb', Math.max(12, (100 * lane.width) / extent) + '%')
    row.style.setProperty('--progress', Math.min(100, (100 * scroll) / (extent - lane.width)) + '%')
  }
  const stock = overflow ? new DOMRect(lane.left, lane.top, count * stride, lane.height) : lane
  // Rows are emitted back to front, ending each group with its host.
  let column = 0
  const layout = []
  for (let first = 0; first < items.length;) {
    let last = first
    while (items[last].kind === 'attachment') {
      last++
    }
    const host = items[last]
    const at = (slot: number) => {
      const base = pose(stock, host.kind, slot, count, host.card, options, gap)
      if (overflow) {
        base.x = lane.left + (slot + 0.5) * stride - scroll
        // Desktop rows share their edges with zones and the stack.
        // Keep scrolled-out cards clear of those controls.
        const edge = small || options.wide || podLane ? 0 : base.w / 2
        base.clipped = base.x + edge < lane.left || base.x - edge > lane.right
      }
      return base
    }
    for (let i = first; i <= last; i++) {
      const { kind, el, card, share } = items[i]
      const base = at(column)
      column += share
      base.z += 3 * (i - first)
      // The exposed title strip is the focus target of an overlapped card.
      let width = base.w * Math.min(1, base.exposed ?? 1)
      if (i !== last) {
        el.dataset['host'] = String(host.card.id)
        el.dataset['depth'] = String(last - i)
        width = at(column).x - base.x
        base.yaw = 0
        base.h *= 0.95
      }
      layout.push({ kind, el, card, base, width, left: base.x - lane.x + scroll - base.w / 2 })
    }
    first = last + 1
  }
  const end = layout.at(-1)
  if (end && (small || row.classList.contains('row'))) {
    tuckToggle(row, end.base.x + end.base.w / 2, lane)
  }
  return layout
}

// Lay out at the original scale so zoom never reflows a row. CSS scales
// the hit targets with the field. Canvas poses need the same transform.
export function placedRow(
  game: HTMLElement,
  row: HTMLElement,
  find: (id: number) => Card,
  options: Settings,
  choiceGap: number,
  rect: DOMRect,
) {
  const bounds = row.getBoundingClientRect()
  if (!bounds.width || !bounds.height) {
    return []
  }
  const zoom =
    game.hasAttribute('data-magnified') && row.closest('#field') ? Number(game.dataset['zoom']) : 1
  const lane =
    zoom === 1 ? bounds : new DOMRect(bounds.x, bounds.y, bounds.width / zoom, bounds.height / zoom)
  const entries = layoutRow(row, lane, find, options, choiceGap)
  for (const { el, base, width, left } of entries) {
    // The SVG overlay is outside the scrolling lane. Publish the same visibility the canvas uses.
    el.toggleAttribute('data-lane-clipped', !!base.clipped)
    // Clip native buttons to the visible card so focus cannot scroll the
    // board when part of the hand extends below the viewport.
    Object.assign(el.style, {
      left: left + 'px',
      top: base.y - lane.y - base.h / 2 + 'px',
      width: width + 'px',
      height: Math.min(base.h, rect.bottom - base.y + base.h / 2) + 'px',
      zIndex: Math.round(base.z),
    })
    if (zoom !== 1) {
      el.style.height = base.h + 'px'
      base.x = lane.x + (base.x - lane.x) * zoom
      base.y = lane.y + (base.y - lane.y) * zoom
      base.w *= zoom
      base.h *= zoom
    }
  }
  return entries
}
