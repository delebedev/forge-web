import { expect, test } from 'bun:test'
import { findPlace, isFree } from './placement'

const table = { x: 0, y: 0, w: 1000, h: 600 }
const body = { w: 84, h: 104 }

test('he stands near the wanted point and touches nothing', () => {
  const card = { x: 700, y: 200, w: 200, h: 200 }
  const place = findPlace(body, table, { x: 760, y: 250 }, [card])
  expect(place).not.toBeNull()
  expect(isFree({ ...place!, ...body }, [card])).toBe(true)
  expect(Math.abs(place!.x - 760) + Math.abs(place!.y - 250)).toBeLessThan(220)
})

test('a full table has no place for him', () => {
  expect(findPlace(body, table, { x: 500, y: 300 }, [table])).toBeNull()
  expect(findPlace(body, { x: 0, y: 0, w: 60, h: 600 }, { x: 0, y: 0 }, [])).toBeNull()
})

test('a letter covers cards only when there is no other place, and a decision never', () => {
  const letter = { w: 300, h: 300 }
  const left = { x: 0, y: 0, w: 500, h: 600 }
  const right = { x: 500, y: 0, w: 500, h: 600 }
  const apart = findPlace(letter, table, { x: 600, y: 100 }, [], [right])
  expect(apart!.x + letter.w).toBeLessThanOrEqual(500)
  const over = findPlace(letter, table, { x: 600, y: 100 }, [left], [right])
  expect(over!.x).toBeGreaterThanOrEqual(500)
})
