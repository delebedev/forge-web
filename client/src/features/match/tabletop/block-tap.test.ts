import { expect, test } from 'bun:test'
import { blockTap, blockerFull } from './block-tap'

type Pair = [number, number]
const scene = (legal: Pair[], pairs: Pair[]) => ({ legal, pairs })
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
