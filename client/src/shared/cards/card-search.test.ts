import { expect, test } from 'bun:test'
import { matchesCardName } from './card-search'

test('filtering prompt choices accepts partial names and clearing the filter restores every choice', () => {
  expect(matchesCardName('Lim-Dûl the Necromancer', 'DUL THE')).toBe(true)
  expect(matchesCardName('Fire // Ice', 'frost')).toBe(false)
  expect(matchesCardName('Fire // Ice', '  ')).toBe(true)
  expect(matchesCardName('Fire // Ice', ', //')).toBe(true)
})
