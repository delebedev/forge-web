import { expect, test } from 'bun:test'
import { AnnotationType } from '../generated/gre'
import { damageFact, projectGameEvents } from './game-events'
import { applyGsm, EMPTY_GAME_STATE } from './gre-accumulator'

test('shares wire damage facts with presentation without treating seat ids as object aliases', () => {
  const annotation = {
    type: [AnnotationType.DamageDealt],
    affectorId: 100,
    affectedIds: [0, 2, 120],
    details: [{ key: 'damage', valueUint32: [3] }],
  }
  expect(damageFact(annotation)).toEqual({ sourceId: 100, affectedIds: [2, 120], amount: 3 })
  expect(damageFact({ ...annotation, details: [] })?.amount).toBe(0)
  expect(damageFact({ ...annotation, type: [AnnotationType.ModifiedLife] })).toBeNull()

  const previous = applyGsm(EMPTY_GAME_STATE, {
    gameStateId: 1,
    players: [{ systemSeatNumber: 2, lifeTotal: 20 }],
  })
  const state = applyGsm(previous, { gameStateId: 2, annotations: [annotation] })
  expect(projectGameEvents(previous, state)).toEqual([
    {
      kind: 'damage',
      sourceId: 100,
      source: null,
      affectedIds: [2, 120],
      recipients: [{ seatId: 2 }, { card: null }],
      amount: 3,
    },
  ])
})
