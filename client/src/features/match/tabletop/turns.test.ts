import { expect, test } from 'bun:test'
import { openingHandBoard } from '../catalogue/fixtures'
import { createFixture } from '../catalogue/fixture-builder'
import { battlefield } from './cards'
import { project } from './projection'
import { turnDecision } from './turns'

test('only opening decisions replace the generic replay prompt with the deal', () => {
  const board = openingHandBoard()
  function replay() {
    const phase = turnDecision(board, 'replay')
    return project(board, phase, '', 0, undefined, true)
  }
  expect(replay()).toMatchObject({ phase: 'mulligan', recordedPrompt: null })
  const group = {
    kind: 'group' as const,
    interactionKey: 2,
    message: 'Group cards',
    groupCandidates: [],
    groupSpecs: [],
  }
  board.prompt = { ...group, mulliganBottom: 0 }
  expect(replay()).toMatchObject({ phase: 'bottom', recordedPrompt: null })
  board.prompt = group
  expect(replay()).toMatchObject({ phase: 'watch', recordedPrompt: group })
})

test('pod attackers retain the name of their defending seat or permanent', () => {
  const { board, card } = createFixture(100)
  const attacking = (
    controllerSeatId: number,
    attackTargetId: number,
    attackTargetName?: string,
  ) => ({
    ...card('Goblin', { pt: '1/1', attacking: true }),
    controllerSeatId,
    attackTargetId,
    attackTargetName,
  })
  const state = board({
    battlefield: [attacking(1, 4)],
    opponentBattlefield: [attacking(3, 1), attacking(3, 4), attacking(3, 150, 'Jace')],
  })
  const field = battlefield(
    state,
    new Map([
      [1, 'You'],
      [4, 'Krenko, Mob Boss'],
    ]),
  )
  expect(field.blockers.map((c) => c.attackTarget)).toEqual(['Krenko, Mob Boss'])
  expect(field.attackers.map((c) => c.attackTarget)).toEqual(['You', 'Krenko, Mob Boss', 'Jace'])
})
