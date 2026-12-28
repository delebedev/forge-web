import { expect, test } from 'bun:test'
import { CounterType } from '@engine/generated/gre'
import { offerLight } from './meshes'
import { markOf, counterBadges, nameLines } from './paint'
import { originCaption } from './pieces'
import type { Card } from './cards'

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

test('an offer is lit by what it does, and a combat pair outranks it', () => {
  expect(offerLight(false, 'possible', true, false)).toBe('action')
  expect(offerLight(false, 'possible', true, true)).toBe('target')
  expect(offerLight(false, 'hover', true, false)).toBe('action')
  expect(offerLight(false, 'hover', false, false)).toBeUndefined()
  expect(offerLight(false, 'normal', false, false)).toBeUndefined()
  expect(offerLight(true, 'possible', true, true)).toBe('combat')
})

test('an outside card names its zone unless its printed frame already does', () => {
  const card = (zone: string) =>
    ({ zone, view: {} }) as Pick<Card, 'zone' | 'outsideOffer' | 'view'>
  for (const zone of ['Graveyard', 'Exile', 'Command zone']) {
    expect(originCaption(false, card(zone))).toBe('')
    expect(originCaption(true, card(zone))).toContain(zone)
  }
  expect(originCaption(false, card('Library top'))).toContain('Library top')
  expect(originCaption(false, card('Ada’s hand'))).toContain('Ada’s hand')
  expect(originCaption(true, card(''))).toBe('')
})

test('a name without a picture wraps by word into at most two lines', () => {
  const lines = (name: string) => nameLines(name, 9, (line) => line.length)
  expect(lines('Cadet')).toEqual(['Cadet'])
  expect(lines('Spawn of Azar')).toEqual(['Spawn of', 'Azar'])
  expect(lines('Goblin Scout of the Hills')).toEqual(['Goblin', 'Scout of the Hills'])
})

test('the companion action shows its offered price in mana glyphs', () => {
  const caption = originCaption(false, {
    zone: 'Companion',
    view: {} as Card['view'],
    outsideOffer: { cast: false, name: 'Lurrus', label: 'Put into hand', cost: '{3}' },
  })
  expect(caption).toContain('ms-cost ms-3')
  expect(caption).not.toContain('{3}')
})

test('the companion keeps its price glyph without an offer', () => {
  const caption = originCaption(false, { zone: 'Companion', view: {} as Card['view'] })
  expect(caption).toContain('ms-cost ms-3')
  expect(caption).not.toContain('{3}')
})
