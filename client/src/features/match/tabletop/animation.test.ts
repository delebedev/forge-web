import { describe, expect, test } from 'bun:test'
import { cssTime, interpolate } from './animation'

const from = { x: 0, y: 0, w: 63, h: 88, z: 0, yaw: 0 }
const to = { x: 100, y: 40, w: 63, h: 88, z: 10, yaw: 0.2 }

describe('board motion timing', () => {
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
