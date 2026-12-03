import { expect, test } from 'bun:test'
import { deckSizeShortfall } from './setup-game-start'

test('an undersized Constructed deck reports its count against 60', () => {
  expect(deckSizeShortfall({ cardCount: 42 })).toBe('42/60 cards')
  expect(deckSizeShortfall({ cardCount: 60 })).toBeNull()
  expect(deckSizeShortfall({ cardCount: 75 })).toBeNull()
})

test('a Commander deck reports its count unless it has exactly 100 cards', () => {
  expect(deckSizeShortfall({ cardCount: 87, hasCommander: true })).toBe('87/100 cards')
  expect(deckSizeShortfall({ cardCount: 101, hasCommander: true })).toBe('101/100 cards')
  expect(deckSizeShortfall({ cardCount: 100, hasCommander: true })).toBeNull()
})
