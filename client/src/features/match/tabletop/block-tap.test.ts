import { expect, test } from 'bun:test'
import { blockEditHint, blockHint, blockTap, blockerFull, dragTargets } from './block-tap'

type Pair = [number, number]
const scene = (legal: Pair[], pairs: Pair[]) => ({
  phase: 'block' as const,
  attackOptions: [],
  legal,
  pairs,
})
const wall = 10
const guard = 20
const bears = 1
const runeclaw = 2

test('a blocker with room for another attacker is selected again and assigned to it', () => {
  const oneBlock = scene(
    [
      [wall, bears],
      [wall, runeclaw],
    ],
    [[wall, bears]],
  )
  expect(blockerFull(oneBlock, wall)).toBe(false)
  expect(blockTap(oneBlock, null, wall)).toBe('select')
  expect(blockTap(oneBlock, wall, runeclaw)).toEqual([wall, runeclaw])
  expect(blockEditHint(oneBlock, new Set([wall]))).toBe('Select a blocker to change blocks.')
})

test('a selected blocker frees one of several blocks by tapping that attacker', () => {
  const both = scene(
    [
      [wall, bears],
      [wall, runeclaw],
    ],
    [
      [wall, bears],
      [wall, runeclaw],
    ],
  )
  expect(blockerFull(both, wall)).toBe(true)
  expect(blockTap(both, null, wall)).toBe('select')
  expect(blockTap(both, wall, bears)).toEqual([wall, bears])
})

test('an ordinary blocker is freed by tapping it again', () => {
  const ordinary = scene([[guard, bears]], [[guard, bears]])
  expect(blockerFull(ordinary, guard)).toBe(true)
  expect(blockTap(ordinary, null, guard)).toEqual([guard, bears])
  expect(blockEditHint(ordinary, new Set([guard]))).toBe('Select a blocker to undo its block.')
  const free = scene(
    [
      [guard, bears],
      [guard, runeclaw],
    ],
    [],
  )
  expect(blockTap(free, null, guard)).toBe('select')
  expect(blockTap(free, null, bears)).toBeUndefined()
})

test('a drag only adds a block and the hints follow the blockers', () => {
  const offers: Pair[] = [
    [wall, bears],
    [wall, runeclaw],
    [guard, bears],
  ]
  const wallBlocksBears = scene(offers, [[wall, bears]])
  expect(dragTargets(wallBlocksBears, wall)).toEqual([runeclaw])
  expect(dragTargets(wallBlocksBears, guard)).toEqual([bears])
  expect(blockHint(wallBlocksBears, wall, false)).toBe(
    'Tap an attacker to block it, or a blocked one to free it.',
  )
  expect(blockHint(wallBlocksBears, guard, false)).toBe('Tap an attacker to block it.')
  const ordinary = scene([[guard, bears]], [[guard, bears]])
  expect(dragTargets(ordinary, guard)).toEqual([])
})
