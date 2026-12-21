import { expect, test } from 'bun:test'
import { openingHandBoard } from '../catalogue/fixtures'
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
