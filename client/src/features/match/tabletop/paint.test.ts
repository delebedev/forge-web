import { expect, test } from 'bun:test'
import { CounterType } from '@engine/generated/gre'
import { markOf, counterBadges } from './paint'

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

test('a Saga keeps lore beside a modifier, and the crest only replaces its own counter', () => {
  const plus = { type: CounterType.P1P1, name: '+1/+1', count: 1 }
  const lore = { type: CounterType.Lore, name: 'Lore', count: 3 }
  const loyalty = { type: CounterType.Loyalty, name: 'Loyalty', count: 4 }
  const defense = { type: CounterType.Defense, name: 'Defense', count: 5 }
  expect(counterBadges([plus, lore]).visible).toEqual([plus, lore])
  expect(counterBadges([plus, loyalty, lore])).toEqual({ visible: [lore, plus], more: true })
  expect(counterBadges([loyalty, plus], 'planeswalker').visible).toEqual([plus])
  expect(counterBadges([plus, defense], 'battle').visible).toEqual([plus])
  expect(counterBadges([loyalty, defense], 'battle').visible).toEqual([loyalty])
})
