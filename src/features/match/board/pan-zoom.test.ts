import { describe, expect, test } from 'bun:test'
import {
  IDLE_GESTURE,
  PAN_SLOP_PX,
  clampTransform,
  fitTransform,
  focusBox,
  paintedScale,
  reduceGesture,
  refit,
  revealBox,
  scaleBounds,
  zoomAbout,
  type GestureEvent,
  type GestureResult,
  type Transform,
} from './pan-zoom'

const viewport = { width: 400, height: 300 }
const content = { width: 800, height: 600 }
// Fit is 0.5: the content exactly covers the viewport.
const fit = fitTransform(viewport, content)

function run(events: GestureEvent[], start: Transform = fit): GestureResult[] {
  let state = IDLE_GESTURE
  let transform = start
  return events.map((event) => {
    const out = reduceGesture(state, transform, event, viewport, content)
    state = out.state
    transform = out.transform
    return out
  })
}

describe('bounds and clamp', () => {
  test('fit contains the content; max is 3x fit but never below 1', () => {
    expect(fit).toEqual({ scale: 0.5, x: 0, y: 0 })
    expect(scaleBounds(viewport, content)).toEqual({ min: 0.5, max: 1.5 })
    expect(scaleBounds(viewport, { width: 4000, height: 3000 }).max).toBe(1)
  })

  test('content smaller than the viewport on one axis is centred on it', () => {
    const wide = { width: 800, height: 200 }
    expect(fitTransform(viewport, wide)).toEqual({ scale: 0.5, x: 0, y: 100 })
    expect(clampTransform({ scale: 0.5, x: -50, y: -80 }, viewport, wide)).toEqual({
      scale: 0.5,
      x: 0,
      y: 100,
    })
  })

  test('zoomed content cannot leave a gap at any edge', () => {
    expect(clampTransform({ scale: 1, x: 50, y: 40 }, viewport, content)).toEqual({
      scale: 1,
      x: 0,
      y: 0,
    })
    expect(clampTransform({ scale: 1, x: -900, y: -900 }, viewport, content)).toEqual({
      scale: 1,
      x: -400,
      y: -300,
    })
    expect(clampTransform({ scale: 9, x: 0, y: 0 }, viewport, content).scale).toBe(1.5)
    expect(clampTransform({ scale: 0.1, x: 0, y: 0 }, viewport, content)).toEqual(fit)
  })
})

describe('zoom about a point', () => {
  test('keeps the content point under the cursor fixed', () => {
    const point = { x: 100, y: 200 }
    const before = { x: (point.x - fit.x) / fit.scale, y: (point.y - fit.y) / fit.scale }
    const next = zoomAbout(fit, 1, point, viewport, content)
    expect(next.scale).toBe(1)
    expect(before.x * next.scale + next.x).toBeCloseTo(point.x)
    expect(before.y * next.scale + next.y).toBeCloseTo(point.y)
  })

  test('clamps the result into bounds', () => {
    expect(zoomAbout(fit, 10, { x: 0, y: 0 }, viewport, content)).toEqual({
      scale: 1.5,
      x: 0,
      y: 0,
    })
  })
})

describe('single pointer', () => {
  test('a press that moves less than the slop is a tap: no pan, click passes', () => {
    const [, move, up] = run([
      { type: 'down', id: 1, x: 100, y: 100 },
      { type: 'move', id: 1, x: 100 + PAN_SLOP_PX - 1, y: 100 },
      { type: 'up', id: 1, x: 107, y: 100, time: 0, background: false },
    ])
    expect(move!.dragging).toBe(false)
    expect(move!.capture).toEqual([])
    expect(up!.suppressClick).toBe(false)
  })

  test('slop is measured from the down point, not step by step', () => {
    const results = run([
      { type: 'down', id: 1, x: 100, y: 100 },
      { type: 'move', id: 1, x: 105, y: 100 },
      { type: 'move', id: 1, x: 110, y: 100 },
    ])
    expect(results[2]!.dragging).toBe(true)
    expect(results[2]!.capture).toEqual([1])
  })

  test('past the slop it pans with the pointer and swallows the click', () => {
    const zoomed = { scale: 1, x: -200, y: -150 }
    const [, start, follow, up] = run(
      [
        { type: 'down', id: 1, x: 100, y: 100 },
        { type: 'move', id: 1, x: 120, y: 100 },
        { type: 'move', id: 1, x: 130, y: 90 },
        { type: 'up', id: 1, x: 130, y: 90, time: 0, background: false },
      ],
      zoomed,
    )
    expect(start!.transform).toEqual({ scale: 1, x: -180, y: -150 })
    expect(follow!.transform).toEqual({ scale: 1, x: -170, y: -160 })
    expect(up!.suppressClick).toBe(true)
    expect(up!.state).toEqual(IDLE_GESTURE)
  })

  test('a drag at fit does not move the board but still swallows the click', () => {
    const [, , up] = run([
      { type: 'down', id: 1, x: 100, y: 100 },
      { type: 'move', id: 1, x: 160, y: 100 },
      { type: 'up', id: 1, x: 160, y: 100, time: 0, background: false },
    ])
    expect(up!.transform).toEqual(fit)
    expect(up!.suppressClick).toBe(true)
  })

  test('a pointer that goes down again after a lost release starts a fresh press', () => {
    const [, again, up] = run([
      { type: 'down', id: 1, x: 100, y: 100 },
      { type: 'down', id: 1, x: 200, y: 200 },
      { type: 'up', id: 1, x: 200, y: 200, time: 0, background: false },
    ])
    expect(again!.dragging).toBe(false)
    expect(again!.state.pinch).toBeNull()
    expect(up!.suppressClick).toBe(false)
  })

  test('cancel ends the gesture without a click to swallow', () => {
    const [, , cancel] = run([
      { type: 'down', id: 1, x: 100, y: 100 },
      { type: 'move', id: 1, x: 160, y: 100 },
      { type: 'cancel', id: 1 },
    ])
    expect(cancel!.suppressClick).toBe(false)
    expect(cancel!.dragging).toBe(false)
  })
})

describe('pinch', () => {
  test('two pointers zoom about their centroid and capture both', () => {
    const results = run([
      { type: 'down', id: 1, x: 150, y: 150 },
      { type: 'down', id: 2, x: 250, y: 150 },
      { type: 'move', id: 2, x: 350, y: 150 },
    ])
    expect(results[1]!.capture).toEqual([1, 2])
    expect(results[1]!.dragging).toBe(true)
    const zoomed = results[2]!.transform
    // Spread doubled: 0.5 -> 1. The content point under the old centroid
    // (200, 150) -> content (400, 300) now sits under the new centroid (250, 150).
    expect(zoomed.scale).toBeCloseTo(1)
    expect(400 * zoomed.scale + zoomed.x).toBeCloseTo(250)
    expect(300 * zoomed.scale + zoomed.y).toBeCloseTo(150)
  })

  test('moving both fingers together pans with the centroid', () => {
    const zoomed = { scale: 1, x: -200, y: -150 }
    const results = run(
      [
        { type: 'down', id: 1, x: 100, y: 100 },
        { type: 'down', id: 2, x: 200, y: 100 },
        { type: 'move', id: 1, x: 110, y: 120 },
        { type: 'move', id: 2, x: 210, y: 120 },
      ],
      zoomed,
    )
    expect(results[3]!.transform).toEqual({ scale: 1, x: -190, y: -130 })
  })

  test('the finger left after a pinch keeps panning and the release swallows the click', () => {
    const zoomed = { scale: 1, x: -200, y: -150 }
    const results = run(
      [
        { type: 'down', id: 1, x: 100, y: 100 },
        { type: 'down', id: 2, x: 200, y: 100 },
        { type: 'up', id: 2, x: 200, y: 100, time: 0, background: false },
        { type: 'move', id: 1, x: 90, y: 100 },
        { type: 'up', id: 1, x: 90, y: 100, time: 10, background: false },
      ],
      zoomed,
    )
    expect(results[3]!.transform).toEqual({ scale: 1, x: -210, y: -150 })
    expect(results[4]!.suppressClick).toBe(true)
  })
})

describe('taps', () => {
  test('a tap on a card or control passes through and never counts toward a double tap', () => {
    const results = run([
      { type: 'down', id: 1, x: 100, y: 100 },
      { type: 'up', id: 1, x: 100, y: 100, time: 0, background: false },
      { type: 'down', id: 1, x: 100, y: 100 },
      { type: 'up', id: 1, x: 100, y: 100, time: 100, background: false },
    ])
    expect(results.every((r) => !r.suppressClick)).toBe(true)
    expect(results[3]!.transform).toEqual(fit)
  })

  test('a double tap on the background toggles 2x fit about the tap, then back to fit', () => {
    const tap = (time: number): GestureEvent[] => [
      { type: 'down', id: 1, x: 100, y: 100 },
      { type: 'up', id: 1, x: 100, y: 100, time, background: true },
    ]
    const results = run([...tap(0), ...tap(200), ...tap(1000), ...tap(1150)])
    const zoomed = results[3]!.transform
    expect(zoomed.scale).toBeCloseTo(1)
    // The content point under the tap stays under it.
    expect(200 * zoomed.scale + zoomed.x).toBeCloseTo(100)
    expect(results[7]!.transform).toEqual(fit)
  })

  test('taps too far apart in time are not a double tap', () => {
    const results = run([
      { type: 'down', id: 1, x: 100, y: 100 },
      { type: 'up', id: 1, x: 100, y: 100, time: 0, background: true },
      { type: 'down', id: 1, x: 100, y: 100 },
      { type: 'up', id: 1, x: 100, y: 100, time: 900, background: true },
    ])
    expect(results[3]!.transform).toEqual(fit)
  })
})

describe('wheel', () => {
  test('ctrl+wheel zooms about the cursor', () => {
    const [out] = run([{ type: 'wheel', x: 0, y: 0, dx: 0, dy: -50, ctrl: true }])
    expect(out!.handled).toBe(true)
    expect(out!.transform.scale).toBeGreaterThan(fit.scale)
    expect(out!.transform.x).toBe(0)
  })

  test('plain wheel at fit is left to the page; zoomed in it pans', () => {
    const [atFit] = run([{ type: 'wheel', x: 0, y: 0, dx: 0, dy: 30, ctrl: false }])
    expect(atFit!.handled).toBe(false)
    const [zoomed] = run([{ type: 'wheel', x: 0, y: 0, dx: 10, dy: 30, ctrl: false }], {
      scale: 1,
      x: -200,
      y: -150,
    })
    expect(zoomed!.handled).toBe(true)
    expect(zoomed!.transform).toEqual({ scale: 1, x: -210, y: -180 })
  })
})

describe('resize and reveal', () => {
  test('a resize keeps the zoom relative to fit and the centred content point', () => {
    const zoomed = { scale: 1, x: -200, y: -150 } // 2x fit, centred on content (400, 300)
    const next = refit(zoomed, viewport, { width: 200, height: 150 }, content)
    expect(next.scale).toBeCloseTo(0.5)
    expect(400 * next.scale + next.x).toBeCloseTo(100)
    expect(300 * next.scale + next.y).toBeCloseTo(75)
  })

  test('reveal pans the minimum to bring a box into view', () => {
    const zoomed = { scale: 1, x: 0, y: 0 }
    const next = revealBox(zoomed, { x: 500, y: 100, width: 60, height: 60 }, viewport, content)
    expect(next).toEqual({ scale: 1, x: -168, y: 0 })
    expect(revealBox(zoomed, { x: 50, y: 50, width: 60, height: 60 }, viewport, content)).toEqual(
      zoomed,
    )
  })

  test('reveal zooms out when the box cannot fit at the current scale', () => {
    const zoomed = { scale: 1.5, x: 0, y: 0 }
    const next = revealBox(zoomed, { x: 100, y: 100, width: 380, height: 100 }, viewport, content)
    // 380 px of box in 400 - 2 * 8 px of room.
    expect(next.scale).toBeCloseTo(384 / 380)
    const left = next.x + 100 * next.scale
    expect(left).toBeGreaterThanOrEqual(8 - 1e-6)
    expect(left + 380 * next.scale).toBeLessThanOrEqual(392 + 1e-6)
  })

  test('focus centres a box at natural size when it fits', () => {
    const next = focusBox({ x: 300, y: 250, width: 200, height: 100 }, viewport, content)
    expect(next).toEqual({ scale: 1, x: -200, y: -150 })
  })

  test('focus scales a box down to fit, but never below fit', () => {
    const tall = focusBox({ x: 0, y: 0, width: 100, height: 400 }, viewport, content)
    expect(tall.scale).toBeCloseTo(284 / 400)
    expect(focusBox({ x: 0, y: 0, width: 800, height: 600 }, viewport, content)).toEqual(fit)
  })
})

describe('paintedScale', () => {
  const inside = (layoutWidth: number, paintedWidth: number) =>
    ({
      closest: () => ({
        offsetWidth: layoutWidth,
        getBoundingClientRect: () => ({ width: paintedWidth }),
      }),
    }) as unknown as Element

  test('is the ratio of painted to layout width inside a surface', () => {
    expect(paintedScale(inside(520, 260))).toBe(0.5)
    expect(paintedScale(inside(360, 720))).toBe(2)
  })

  test('is 1 outside a surface or before it is laid out', () => {
    expect(paintedScale({ closest: () => null } as unknown as Element)).toBe(1)
    expect(paintedScale(inside(0, 0))).toBe(1)
  })
})
