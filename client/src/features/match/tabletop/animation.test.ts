import { describe, expect, test } from 'bun:test'
import { cssTime, drift, interpolate } from './animation'

const from = { x: 0, y: 0, w: 63, h: 88, z: 0, yaw: 0 }
const to = { x: 100, y: 40, w: 63, h: 88, z: 10, yaw: 0.2 }

describe('board motion timing', () => {
  test('a return lifts, a death falls and exile turns away on the same clock', () => {
    const move = { start: 0, from, to, dealing: true }
    const halfway = (destination: 'exile' | 'hand' | 'graveyard') =>
      interpolate({ ...move, destination }, 50, 100).pose
    expect(halfway('hand').y).toBeLessThan(from.y)
    expect(halfway('graveyard').y).toBeGreaterThan(to.y)
    expect(halfway('exile').roll).toBeGreaterThan(0.5)
    expect(interpolate({ ...move, destination: 'exile' }, 100, 100).pose.fit).toBe(0)
  })

  test('reads authored and minified CSS times in milliseconds', () => {
    expect(cssTime('180ms', 1)).toBe(180)
    expect(cssTime('.18s', 1)).toBe(180)
    expect(cssTime(' 0.31s ', 1)).toBe(310)
  })

  test('keeps the default when the stylesheet did not apply', () => {
    expect(cssTime('', 180)).toBe(180)
    expect(cssTime('auto', 210)).toBe(210)
  })

  test('settles a motion without a usable duration instead of producing a NaN pose', () => {
    for (const speed of [NaN, 0]) {
      const { t, pose } = interpolate({ start: 0, from, to }, 50, speed)
      expect(t).toBe(1)
      for (const key of ['x', 'y', 'z', 'yaw', 'fit'] as const) {
        expect(Number.isFinite(pose[key])).toBe(true)
      }
      expect(pose.x).toBe(100)
    }
  })
})

test('a flying card drifts without sinking to its attachments', () => {
  const base = { x: 0, y: 0, z: 12, yaw: 0 }
  const depths = Array.from({ length: 200 }, (_, i) => drift(base, i * 25, 7).z)
  expect(Math.min(...depths)).toBeGreaterThanOrEqual(base.z)
  expect(Math.max(...depths)).toBeGreaterThan(base.z)
})
