import { expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { HitLabels, positionHits, pendingChances, pendingHits, replaceHits } from './DamageNumbers'
import type { PresentationHint } from '@engine/state/presentation-policy'

const damage = (id: number, amount: number): PresentationHint => ({
  kind: 'damage',
  affectedIds: [id],
  amount,
})

function numbers(...hints: PresentationHint[]) {
  const hits = positionHits({ seq: 7, hints }, { left: 30, top: 80 }, (id) =>
    id > 2 ? ({ left: id, top: 100, width: 100, height: 70 } as DOMRect) : undefined,
  )
  return { hits, html: renderToStaticMarkup(<HitLabels hits={hits} />) }
}

test('one hit shows its amount at the damaged permanent, independent of other motion', () => {
  const { hits, html } = numbers({ kind: 'tap', affectedIds: [100] }, damage(100, 2))
  expect(html).toContain('−2')
  expect(html).toContain('data-damage-recipient="100"')
  expect(hits[0]?.left).toBe(134)
})

test('combat separates defenders and keeps simultaneous hits on one permanent distinct', () => {
  const { hits, html } = numbers(damage(100, 2), damage(300, 3), damage(100, 1))
  expect(html.match(/data-damage-recipient="100"/g)).toHaveLength(2)
  expect(html).toContain('data-damage-recipient="300"')
  expect(hits.map((hit) => hit.amount)).toEqual([2, 3, 1])
  expect(hits[0]?.top).not.toEqual(hits[2]?.top)
  expect(new Set(hits.map((hit) => hit.key)).size).toBe(3)
})

test('players use their life change, and zero or missing damage does not float', () => {
  expect(numbers(damage(1, 3), damage(200, 0), { kind: 'damage', affectedIds: [300] }).html).toBe(
    '',
  )
})

test('only newly reached hits float, including frames skipped on return to priority', () => {
  const first = damage(100, 2)
  const second = damage(100, 1)
  const cursor = {
    seq: 4,
    lagging: false,
    hints: [],
    moves: [],
    lastingSteps: [
      { seq: 2, hints: [first] },
      { seq: 3, hints: [second] },
      { seq: 5, hints: [damage(100, 9)] },
    ],
  }
  expect(pendingHits(cursor, 1)).toEqual([first, second])
  expect(pendingHits(cursor, 2)).toEqual([second])
  expect(pendingHits(cursor, 4)).toEqual([])
  expect(pendingHits(cursor)).toEqual([])
  expect(pendingHits({ ...cursor, openingBatch: true })).toEqual([first, second])
  const current = numbers(first, damage(101, 4)).hits
  expect(replaceHits(current, numbers(second).hits).map((hit) => hit.amount)).toEqual([4, 1])
})

test('a roll in a skipped frame is still shown, once', () => {
  const chance = { sourceId: 100, seatId: 1, sides: 20, natural: 14, result: 14, ignored: false }
  const presentation = {
    seq: 9,
    lagging: false,
    hints: [],
    moves: [],
    lastingSteps: [{ seq: 8, hints: [{ kind: 'chance' as const, affectedIds: [], chance }] }],
  }
  expect(pendingChances(presentation, 7)).toEqual([chance])
  expect(pendingChances(presentation, 9)).toEqual([])
  expect(pendingHits(presentation, 7)).toEqual([])
})
