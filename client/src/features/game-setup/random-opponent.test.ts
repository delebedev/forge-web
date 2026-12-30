import { expect, test } from 'bun:test'
import type { DeckDetail } from '@shared/api/contracts'
import {
  previousConstructedOpponent,
  rememberConstructedOpponent,
} from '@shared/cards/previous-constructed-opponent'
import { pickDuelOpponent, randomOpponent } from './random-opponent'

function deck(id: string, userOwned = false): DeckDetail {
  return {
    id,
    name: id,
    cards: [],
    colors: [],
    userOwned,
    hasCommander: false,
    stats: {
      totalCards: 60,
      creatures: 0,
      nonCreatures: 0,
      lands: 0,
      manaCurve: {},
      averageCmc: 0,
    },
  }
}

const pool = [deck('precon:Elven Rally'), deck('precon:Boros Burn'), deck('precon:Merfolk School')]

test('random Constructed opposition uses the same pool for ready-made, saved, and pasted decks', () => {
  try {
    rememberConstructedOpponent(pool[0]!.id)
    for (const player of [pool[0]!, deck('saved', true), deck('pasted:example', true)]) {
      const draw = pickDuelOpponent('random', player, pool, true)
      expect(pool.slice(1).map(({ id }) => id)).toContain(draw.opponent?.id ?? '')
      expect(draw.opponentPreconId).toBe(draw.opponent?.id)
      expect(previousConstructedOpponent()).toBe(pool[0]!.id)
    }
  } finally {
    rememberConstructedOpponent(undefined)
  }
})

test('a random pick skips the last deck without losing other choices', () => {
  expect(randomOpponent(pool, pool[1]!.id, () => 0)).toBe(pool[0])
  expect(randomOpponent(pool, pool[1]!.id, () => 0.99)).toBe(pool[2])
  expect(randomOpponent(pool, 'precon:Red Burn', () => 0.99)).toBe(pool[2])
  const custom = deck('pasted:example', true)
  expect(pickDuelOpponent(custom, pool[0]!, pool, true)).toEqual({ opponent: custom })
})
