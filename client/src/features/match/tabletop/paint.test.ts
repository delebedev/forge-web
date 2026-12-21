import { expect, test } from 'bun:test'
import { markOf } from './paint'

const piece = (classes: string[], dataset: Record<string, string> = {}) => ({
  classList: { contains: (name: string) => classes.includes(name) } as DOMTokenList,
  dataset: dataset as DOMStringMap,
})

test('a chosen target is marked apart from a legal one', () => {
  expect(markOf(piece(['possible'], { targetIndex: '1' }), 'creature', false, false, false)).toBe(
    'possible',
  )
  expect(
    markOf(piece(['possible', 'selected'], { targetIndex: '1' }), 'creature', false, false, false),
  ).toBe('chosen')
  // An attacker or a card being dragged keeps the plain selected mark.
  expect(markOf(piece(['selected']), 'creature', false, false, false)).toBe('selected')
})
