import { expect, test } from 'bun:test'

import { hiddenParts, MATCH_BOARD } from './board-shows'

test('a match hides nothing, and another board names only what it leaves out', () => {
  expect(hiddenParts(MATCH_BOARD)).toBeUndefined()
  expect(hiddenParts({ ...MATCH_BOARD, players: 'commanders', log: false, hand: false })).toBe(
    'log hand',
  )
})
