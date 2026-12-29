import { expect, test } from 'bun:test'
import { savedGame } from './saved-game'

test('a saved starter identifies its own list and turn even before setup picks a deck', () => {
  expect(
    savedGame(
      {
        gameType: 'commander',
        deckId: 'precon:Teval - Graveyard Lands',
        seat1Deck: '[Commander]\n1 Teval, the Balanced Scale\n[Deck]\n1 Forest',
      },
      3,
      null,
    ),
  ).toEqual({
    title: 'Teval - Graveyard Lands',
    detail: 'Commander · Turn 3',
    commander: 'Teval, the Balanced Scale',
  })
})

test('an unknown list keeps the format and never exposes a deck id', () => {
  expect(savedGame({ gameType: 'constructed', deckId: 'pasted:abcd' }, 1, null)).toMatchObject({
    title: 'Constructed',
    detail: 'Turn 1',
  })
})

test('a puzzle keeps its title', () => {
  expect(savedGame({ challengeId: 'test', label: 'One last shot' }, 2, null)).toMatchObject({
    title: 'One last shot',
    detail: 'Puzzle · Turn 2',
  })
})
