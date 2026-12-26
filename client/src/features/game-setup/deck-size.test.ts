import { expect, test } from 'bun:test'
import { deckSizeProblem, partitionByDeckSize } from './deck-size'

test('a Constructed deck needs at least 60 cards', () => {
  expect(deckSizeProblem({ cardCount: 42 })).toBe('42/60 cards')
  expect(deckSizeProblem({ cardCount: 60 })).toBeNull()
  expect(deckSizeProblem({ cardCount: 75 })).toBeNull()
})

test('a deck awaiting the card index can start, but a known missing card blocks play', () => {
  const saved = { cardCount: 60, format: 'Timeless' }
  expect(deckSizeProblem({ ...saved, metadataComplete: undefined })).toBeNull()
  expect(deckSizeProblem({ ...saved, metadataComplete: false })).toBe('Card not found')
})

test('a Commander deck needs exactly 100 cards and says which way to fix it', () => {
  expect(deckSizeProblem({ cardCount: 87, hasCommander: true })).toBe('87/100 cards')
  expect(deckSizeProblem({ cardCount: 101, hasCommander: true })).toBe(
    '101 cards · needs exactly 100',
  )
  expect(deckSizeProblem({ cardCount: 100, hasCommander: true })).toBeNull()
})

test('decks split into playable ones and ones listed with their problem', () => {
  const short = { cardCount: 42 }
  const ready = { cardCount: 60 }
  expect(partitionByDeckSize([short, ready])).toEqual({
    playable: [ready],
    unplayable: [{ deck: short, problem: '42/60 cards' }],
  })
})

test('the stored format makes a deck Commander, so one without a commander starts no game', () => {
  const unfinished = { cardCount: 99, format: 'Commander', hasCommander: false }
  expect(deckSizeProblem(unfinished)).toBe('Choose a commander')
  expect(deckSizeProblem({ ...unfinished, cardCount: 100 })).toBe('Choose a commander')
})
