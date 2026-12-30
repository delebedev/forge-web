import { expect, spyOn, test } from 'bun:test'
import { decksStore } from '@features/decks/decks-store'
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

test('a saved Constructed game keeps the name of a retired ready-made deck', () => {
  expect(
    savedGame(
      {
        gameType: 'constructed',
        deckId: 'precon:Red Burn',
        seat1Deck: '4 Lightning Bolt\n56 Mountain',
      },
      7,
      null,
    ),
  ).toMatchObject({ title: 'Red Burn', detail: 'Constructed · Turn 7' })
})

test('a puzzle keeps its title', () => {
  expect(savedGame({ challengeId: 'test', label: 'One last shot' }, 2, null)).toMatchObject({
    title: 'One last shot',
    detail: 'Puzzle · Turn 2',
  })
})

test('a saved game only borrows the name of the same deck with the same list', () => {
  const picked = {
    id: 'mine',
    name: 'My elves',
    colors: [],
    cards: [],
    content: '[Commander]\n1 Ezuri, Renegade Leader\n[Deck]\n99 Forest',
    hasCommander: true,
    stats: {
      totalCards: 100,
      creatures: 1,
      nonCreatures: 0,
      lands: 99,
      manaCurve: {},
      averageCmc: 3,
    },
  }
  const config = { gameType: 'commander', deckId: picked.id, seat1Deck: picked.content } as const
  expect(savedGame(config, 3, picked).title).toBe('My elves')
  expect(savedGame(config, 3, { ...picked, id: 'copy' }).title).toBe('Ezuri, Renegade Leader')
  expect(savedGame(config, 3, { ...picked, content: '60 Plains' }).title).toBe(
    'Ezuri, Renegade Leader',
  )
  const moved = spyOn(decksStore, 'currentId').mockImplementation((id) =>
    id === 'pasted:1' ? 'mine' : id,
  )
  try {
    expect(savedGame({ ...config, deckId: 'pasted:1' }, 3, picked).title).toBe('My elves')
    expect(savedGame(config, 3, { ...picked, id: 'pasted:1' }).title).toBe('My elves')
  } finally {
    moved.mockRestore()
  }
})

test('the resume title uses the commander name and its picture uses the saved edition', () => {
  expect(
    savedGame(
      { gameType: 'commander', seat1Deck: '[Commander]\n1 Krenko, Mob Boss (DDN) 52' },
      2,
      null,
    ),
  ).toMatchObject({
    title: 'Krenko, Mob Boss',
    commander: 'Krenko, Mob Boss',
    printing: { setCode: 'DDN', collectorNumber: '52' },
  })
})
