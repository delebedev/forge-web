import { expect, test } from 'bun:test'
import { applyGsm, EMPTY_GAME_STATE } from './gre-accumulator'
import { buildBoardProjection } from './gre-projection'
import type { CardMeta } from './gre-view-types'
import { AttackState, GameStateType, ZoneType } from '../generated/gre'

const meta = new Map<number, CardMeta>([
  [1, { grpId: 1, name: 'Raging Goblin', types: 'Creature' }],
  [2, { grpId: 2, name: 'Liliana of the Veil', types: 'Planeswalker' }],
])

function combat(targets: number[]) {
  return applyGsm(EMPTY_GAME_STATE, {
    type: GameStateType.Full,
    gameStateId: 1,
    players: [
      { systemSeatNumber: 1, lifeTotal: 20 },
      { systemSeatNumber: 2, lifeTotal: 20 },
    ],
    turnInfo: { turnNumber: 4, phase: 4, activePlayer: 2, priorityPlayer: 1 },
    zones: [{ zoneId: 28, type: ZoneType.Battlefield, objectInstanceIds: [300, 401, 402, 403] }],
    gameObjects: [
      { instanceId: 300, grpId: 2, controllerSeatId: 1, ownerSeatId: 1 },
      ...targets.map((targetId, index) => ({
        instanceId: 401 + index,
        grpId: 1,
        controllerSeatId: 2,
        ownerSeatId: 2,
        attackState: AttackState.Attacking,
        attackInfo: { targetId },
      })),
    ],
  })
}

test('each attacker names the planeswalker it attacks, and the planeswalker counts them', () => {
  const board = buildBoardProjection(combat([300, 300, 1]), meta, false)
  expect(board.opponentBattlefield.map((card) => card.attackTargetName)).toEqual([
    'Liliana of the Veil',
    'Liliana of the Veil',
    undefined,
  ])
  expect(board.battlefield).toMatchObject([{ name: 'Liliana of the Veil', attackedBy: 2 }])
})

test('an attack on the player leaves every permanent unmarked', () => {
  const board = buildBoardProjection(combat([1, 1]), meta, false)
  expect(board.opponentBattlefield.some((card) => card.attackTargetName)).toBe(false)
  expect(board.battlefield[0]?.attackedBy).toBeUndefined()
})
