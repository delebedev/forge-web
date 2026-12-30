import { expect, test } from 'bun:test'
import type { DeckDetail } from '@shared/api/contracts'
import {
  previousConstructedOpponent,
  rememberConstructedOpponent,
} from '@shared/cards/previous-constructed-opponent'
import { pickDuelOpponent, randomConstructedOpponent } from './random-opponent'
import { installedChallengeDeck } from './use-constructed-decks'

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

const pauper = [deck('precon:Green Stompy'), deck('precon:Blue Tempo')]
const challenges = [deck('precon:Equipment'), deck('precon:Dragons'), deck('precon:Spirits')]
const draw = (player: DeckDetail, previous: string | null = null, roll = 0) =>
  randomConstructedOpponent(player, pauper, challenges, previous, () => roll)

test('a Pauper starter gets other Pauper opposition; saved and pasted lists get challenge decks', () => {
  expect(draw(pauper[0]!)).toBe(pauper[0])
  expect(draw(pauper[0]!, pauper[0]!.id)).toBe(pauper[1])
  expect(draw(deck('saved', true))).toBe(challenges[0])
  expect(draw(deck('pasted:example', true))).toBe(challenges[0])
  expect(draw(challenges[0]!)).toBe(challenges[0])
})

test('a second draw skips the previous opponent without losing other choices', () => {
  const player = deck('saved', true)
  expect(draw(player, challenges[1]!.id, 0)).toBe(challenges[0])
  expect(draw(player, challenges[1]!.id, 0.99)).toBe(challenges[2])
  expect(draw(player, pauper[0]!.id, 0.99)).toBe(challenges[2])
})

test('a remembered challenge deck follows the installed list, not the saved snapshot', () => {
  const pool = { status: 'ready' as const, decks: challenges }
  const old = { ...challenges[0]!, content: 'old contents' }
  expect(installedChallengeDeck(old, pauper, pool)).toBe(challenges[0])
  expect(installedChallengeDeck(deck('precon:Dropped'), pauper, pool)).toBeNull()
  expect(installedChallengeDeck(pauper[0]!, pauper, pool)).toBe(pauper[0])
  const saved = deck('saved', true)
  expect(installedChallengeDeck(saved, pauper, pool)).toBe(saved)
})

test('a proposed launch does not replace the last opponent until the new game starts', () => {
  const player = deck('saved', true)
  try {
    rememberConstructedOpponent(challenges[0]!.id)
    const draw = pickDuelOpponent('random', player, pauper, challenges)
    expect(draw.opponent).not.toBe(challenges[0])
    expect(previousConstructedOpponent()).toBe(challenges[0]!.id)
    const custom = deck('pasted:example', true)
    expect(pickDuelOpponent(custom, player, pauper, challenges)).toEqual({ opponent: custom })
  } finally {
    rememberConstructedOpponent(undefined)
  }
})
