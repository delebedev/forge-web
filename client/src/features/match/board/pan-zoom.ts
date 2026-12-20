/**
 * Pure state and math for a pan-and-zoom surface: a fixed-size content canvas
 * scaled to fit a viewport, which the player can pinch, drag and double-tap.
 *
 * Coordinates are viewport-local CSS pixels (origin at the viewport's top-left).
 * The transform maps a content point `p` to `p * scale + (x, y)`, matching
 * `transform: translate(x, y) scale(scale)` with `transform-origin: 0 0`.
 */

export type Transform = { scale: number; x: number; y: number }
export type Size = { width: number; height: number }
export type Point = { x: number; y: number }
export type Box = Point & Size

/** Movement before a single pointer becomes a pan; below it a press stays a tap. */
export const PAN_SLOP_PX = 8
/** Upper zoom bound as a multiple of the fit scale (never below 1). */
export const MAX_ZOOM_OF_FIT = 3
/** Scale a double tap zooms to, as a multiple of the fit scale. */
export const DOUBLE_TAP_ZOOM_OF_FIT = 2
export const DOUBLE_TAP_MS = 300
export const DOUBLE_TAP_DISTANCE_PX = 24
/** Wheel delta per e-fold of zoom for ctrl+wheel (trackpad pinch). */
export const WHEEL_ZOOM_SENSITIVITY = 0.01
/**
 * Dispatched (bubbling) from the surface once a new transform is painted and
 * when an animated change ends, so layers that measure content positions on
 * screen (arrows, travel) can measure again.
 */
export const PAN_ZOOM_CHANGE_EVENT = 'panzoomchange'
/** Room kept around an element brought into view. */
export const REVEAL_MARGIN_PX = 8
const SCALE_EPSILON = 1e-3

export function fitScale(viewport: Size, content: Size): number {
  if (viewport.width <= 0 || viewport.height <= 0 || content.width <= 0 || content.height <= 0) {
    return 1
  }
  return Math.min(viewport.width / content.width, viewport.height / content.height)
}

export function scaleBounds(viewport: Size, content: Size): { min: number; max: number } {
  const fit = fitScale(viewport, content)
  return { min: fit, max: Math.max(1, fit * MAX_ZOOM_OF_FIT) }
}

function clampAxis(offset: number, scaled: number, available: number): number {
  if (scaled <= available) {
    return (available - scaled) / 2
  }
  return Math.min(0, Math.max(available - scaled, offset))
}

/** Bounds the scale and keeps the content covering the viewport (centred when smaller). */
export function clampTransform(t: Transform, viewport: Size, content: Size): Transform {
  const { min, max } = scaleBounds(viewport, content)
  const scale = Math.min(max, Math.max(min, t.scale))
  return {
    scale,
    x: clampAxis(t.x, content.width * scale, viewport.width),
    y: clampAxis(t.y, content.height * scale, viewport.height),
  }
}

export function fitTransform(viewport: Size, content: Size): Transform {
  return clampTransform({ scale: 0, x: 0, y: 0 }, viewport, content)
}

export function isZoomedIn(t: Transform, viewport: Size, content: Size): boolean {
  return t.scale > fitScale(viewport, content) * (1 + SCALE_EPSILON)
}

/** Scales to `scale` keeping the content point under `point` fixed, then clamps. */
export function zoomAbout(
  t: Transform,
  scale: number,
  point: Point,
  viewport: Size,
  content: Size,
): Transform {
  const { min, max } = scaleBounds(viewport, content)
  const next = Math.min(max, Math.max(min, scale))
  const cx = (point.x - t.x) / t.scale
  const cy = (point.y - t.y) / t.scale
  return clampTransform(
    { scale: next, x: point.x - cx * next, y: point.y - cy * next },
    viewport,
    content,
  )
}

export function panBy(t: Transform, dx: number, dy: number, viewport: Size, content: Size) {
  return clampTransform({ ...t, x: t.x + dx, y: t.y + dy }, viewport, content)
}

/** Double-tap: back to fit when zoomed in, otherwise 2x fit about the tap. */
export function toggleZoom(t: Transform, point: Point, viewport: Size, content: Size): Transform {
  if (isZoomedIn(t, viewport, content)) {
    return fitTransform(viewport, content)
  }
  return zoomAbout(
    t,
    fitScale(viewport, content) * DOUBLE_TAP_ZOOM_OF_FIT,
    point,
    viewport,
    content,
  )
}

/**
 * Carries a transform across a viewport resize: the zoom relative to fit and
 * the content point at the viewport centre stay where they were.
 */
export function refit(t: Transform, previous: Size, next: Size, content: Size): Transform {
  if (previous.width <= 0 || previous.height <= 0) {
    return fitTransform(next, content)
  }
  const ratio = t.scale / fitScale(previous, content)
  const scale = ratio * fitScale(next, content)
  const cx = (previous.width / 2 - t.x) / t.scale
  const cy = (previous.height / 2 - t.y) / t.scale
  return clampTransform(
    { scale, x: next.width / 2 - cx * scale, y: next.height / 2 - cy * scale },
    next,
    content,
  )
}

/**
 * The smallest pan (and, if the box cannot fit at the current scale, zoom out)
 * that brings a content-space box fully into view with a margin.
 */
export function revealBox(t: Transform, box: Box, viewport: Size, content: Size): Transform {
  const m = REVEAL_MARGIN_PX
  const room = Math.min(
    (viewport.width - 2 * m) / Math.max(1, box.width),
    (viewport.height - 2 * m) / Math.max(1, box.height),
  )
  let next = t
  if (room > 0 && t.scale > room) {
    const centre = {
      x: t.x + (box.x + box.width / 2) * t.scale,
      y: t.y + (box.y + box.height / 2) * t.scale,
    }
    next = zoomAbout(t, room, centre, viewport, content)
  }
  const shift = (offset: number, start: number, size: number, available: number) => {
    const lo = offset + start * next.scale
    const hi = lo + size * next.scale
    if (lo < m) {
      return offset + (m - lo)
    }
    if (hi > available - m) {
      return offset - (hi - (available - m))
    }
    return offset
  }
  return clampTransform(
    {
      scale: next.scale,
      x: shift(next.x, box.x, box.width, viewport.width),
      y: shift(next.y, box.y, box.height, viewport.height),
    },
    viewport,
    content,
  )
}

/**
 * Centres a content-space box at the largest scale that shows it whole with a
 * margin, no larger than `maxScale` and never below fit.
 */
export function focusBox(box: Box, viewport: Size, content: Size, maxScale = 1): Transform {
  const m = REVEAL_MARGIN_PX
  const scale = Math.max(
    fitScale(viewport, content),
    Math.min(
      maxScale,
      (viewport.width - 2 * m) / Math.max(1, box.width),
      (viewport.height - 2 * m) / Math.max(1, box.height),
    ),
  )
  return clampTransform(
    {
      scale,
      x: viewport.width / 2 - (box.x + box.width / 2) * scale,
      y: viewport.height / 2 - (box.y + box.height / 2) * scale,
    },
    viewport,
    content,
  )
}

// ---- Gesture reducer -------------------------------------------------------

type Pinch = { distance: number; centroid: Point }

export type GestureState = {
  /** Active pointers by id, viewport-local. */
  pointers: Record<number, Point>
  /** Where the single pointer went down; slop is measured from here. */
  origin: Point | null
  /** True once the gesture panned past the slop or became a pinch. */
  dragging: boolean
  pinch: Pinch | null
  lastTap: { time: number; x: number; y: number } | null
}

export const IDLE_GESTURE: GestureState = {
  pointers: {},
  origin: null,
  dragging: false,
  pinch: null,
  lastTap: null,
}

export type GestureEvent =
  | { type: 'down'; id: number; x: number; y: number }
  | { type: 'move'; id: number; x: number; y: number }
  /** `background`: the release landed on the surface, not on a control or card. */
  | { type: 'up'; id: number; x: number; y: number; time: number; background: boolean }
  | { type: 'cancel'; id: number }
  | { type: 'wheel'; x: number; y: number; dx: number; dy: number; ctrl: boolean }

export type GestureResult = {
  state: GestureState
  transform: Transform
  /** A gesture is running: the surface should drop transitions. */
  dragging: boolean
  /** Pointer ids the surface should capture now (slop just passed, or pinch began). */
  capture: number[]
  /** The click that follows this release must not reach the content. */
  suppressClick: boolean
  /** The event was consumed (wheel): the caller should prevent its default. */
  handled: boolean
}

function centroidOf(points: Point[]): Point {
  const sum = points.reduce((acc, p) => ({ x: acc.x + p.x, y: acc.y + p.y }), { x: 0, y: 0 })
  return { x: sum.x / points.length, y: sum.y / points.length }
}

function pinchOf(pointers: Record<number, Point>): Pinch | null {
  const points = Object.values(pointers)
  if (points.length < 2) {
    return null
  }
  const [a, b] = points as [Point, Point]
  return { distance: Math.hypot(a.x - b.x, a.y - b.y), centroid: centroidOf([a, b]) }
}

function without(pointers: Record<number, Point>, id: number): Record<number, Point> {
  const rest = { ...pointers }
  delete rest[id]
  return rest
}

export function reduceGesture(
  state: GestureState,
  t: Transform,
  event: GestureEvent,
  viewport: Size,
  content: Size,
): GestureResult {
  const result = (
    next: GestureState,
    transform: Transform = t,
    extra: Partial<Pick<GestureResult, 'capture' | 'suppressClick' | 'handled'>> = {},
  ): GestureResult => ({
    state: next,
    transform,
    dragging: next.dragging,
    capture: extra.capture ?? [],
    suppressClick: extra.suppressClick ?? false,
    handled: extra.handled ?? false,
  })

  switch (event.type) {
    case 'down': {
      // A pointer that goes down again lost its release (a mouse let go outside
      // the surface before the slop): start over rather than read it as a pinch.
      const known = state.pointers[event.id] ? {} : state.pointers
      const pointers = { ...known, [event.id]: { x: event.x, y: event.y } }
      const ids = Object.keys(pointers).map(Number)
      if (ids.length === 1) {
        return result({ ...state, pointers, origin: { x: event.x, y: event.y }, dragging: false })
      }
      // A second finger turns the press into a pinch; neither finger may click.
      return result(
        { ...state, pointers, origin: null, dragging: true, pinch: pinchOf(pointers) },
        t,
        { capture: ids.slice(0, 2) },
      )
    }
    case 'move': {
      const previous = state.pointers[event.id]
      if (!previous) {
        return result(state)
      }
      const pointers = { ...state.pointers, [event.id]: { x: event.x, y: event.y } }
      if (state.pinch) {
        const pinch = pinchOf(pointers)
        if (!pinch) {
          return result({ ...state, pointers })
        }
        const ratio = state.pinch.distance > 0 ? pinch.distance / state.pinch.distance : 1
        const cx = (state.pinch.centroid.x - t.x) / t.scale
        const cy = (state.pinch.centroid.y - t.y) / t.scale
        const { min, max } = scaleBounds(viewport, content)
        const scale = Math.min(max, Math.max(min, t.scale * ratio))
        const next = clampTransform(
          { scale, x: pinch.centroid.x - cx * scale, y: pinch.centroid.y - cy * scale },
          viewport,
          content,
        )
        return result({ ...state, pointers, pinch }, next)
      }
      if (!state.dragging) {
        const origin = state.origin ?? previous
        if (Math.hypot(event.x - origin.x, event.y - origin.y) < PAN_SLOP_PX) {
          // Keep the down position so the slop measures total travel.
          return result(state)
        }
        const next = panBy(t, event.x - origin.x, event.y - origin.y, viewport, content)
        return result({ ...state, pointers, dragging: true }, next, { capture: [event.id] })
      }
      return result(
        { ...state, pointers },
        panBy(t, event.x - previous.x, event.y - previous.y, viewport, content),
      )
    }
    case 'up': {
      if (!state.pointers[event.id]) {
        return result(state)
      }
      const pointers = without(state.pointers, event.id)
      if (Object.keys(pointers).length > 0) {
        // One finger left after a pinch: it keeps panning, still a drag.
        return result({ ...state, pointers, pinch: pinchOf(pointers), origin: null })
      }
      if (state.dragging) {
        return result({ ...IDLE_GESTURE }, t, { suppressClick: true })
      }
      if (!event.background) {
        return result({ ...IDLE_GESTURE })
      }
      const last = state.lastTap
      const doubleTap =
        last != null &&
        event.time - last.time <= DOUBLE_TAP_MS &&
        Math.hypot(event.x - last.x, event.y - last.y) <= DOUBLE_TAP_DISTANCE_PX
      if (doubleTap) {
        return result({ ...IDLE_GESTURE }, toggleZoom(t, event, viewport, content))
      }
      return result({ ...IDLE_GESTURE, lastTap: { time: event.time, x: event.x, y: event.y } })
    }
    case 'cancel': {
      const pointers = without(state.pointers, event.id)
      if (Object.keys(pointers).length > 0) {
        return result({ ...state, pointers, pinch: pinchOf(pointers), origin: null })
      }
      return result({ ...IDLE_GESTURE })
    }
    case 'wheel': {
      if (event.ctrl) {
        const scale = t.scale * Math.exp(-event.dy * WHEEL_ZOOM_SENSITIVITY)
        return result(state, zoomAbout(t, scale, event, viewport, content), { handled: true })
      }
      if (!isZoomedIn(t, viewport, content)) {
        // At fit the page keeps its own scrolling.
        return result(state)
      }
      return result(state, panBy(t, -event.dx, -event.dy, viewport, content), { handled: true })
    }
  }
}

/**
 * The on-screen scale of an element's layout pixels: below 1 inside a
 * zoomed-out surface, 1 outside any surface. Use it to turn a screen distance
 * into a CSS length for an element inside the content.
 */
export function paintedScale(element: Element): number {
  const content = element.closest<HTMLElement>('[data-pan-zoom-content]')
  if (!content || content.offsetWidth === 0) {
    return 1
  }
  return content.getBoundingClientRect().width / content.offsetWidth
}
