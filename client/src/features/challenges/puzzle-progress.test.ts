import { describe, expect, it } from 'bun:test'
import { pageStorage } from '@shared/browser-storage'
import {
  PUZZLE_PROGRESS_KEY,
  nextUnsolvedPuzzle,
  puzzleProgress,
  recordPuzzleSolved,
  recordPuzzleStart,
} from './puzzle-progress'

function memoryStorage() {
  const values = new Map<string, string>()
  return {
    values,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
  }
}

const first = 'bolt-at-three-v1'
const second = 'grow-for-lethal-v1'
const third = 'new-daily'
const puzzles = [first, second, third].map((id) => ({
  id,
  name: id,
  cover: 'Mountain',
  difficulty: 'Easy',
  mission: 'Win',
  theme: 'Practice',
}))

describe('puzzle progress', () => {
  it('counts tries until the first solve, then keeps that count', () => {
    const storage = memoryStorage()
    recordPuzzleStart(first!, storage)
    recordPuzzleStart(first!, storage)
    recordPuzzleStart(first!, storage)
    expect(recordPuzzleSolved(first!, new Date('2026-12-19T10:00:00Z'), storage)).toEqual({
      firstSolve: true,
      tries: 3,
    })
    recordPuzzleStart(first!, storage)
    expect(recordPuzzleSolved(first!, new Date(), storage)).toEqual({ firstSolve: false, tries: 3 })

    expect(JSON.parse(storage.values.get(PUZZLE_PROGRESS_KEY)!)).toEqual({
      [first!]: { tries: 3, solved: '2026-12-19' },
    })
    expect(puzzleProgress(storage)[first!]?.solved).toBe('2026-12-19')
  })

  it('offers the next unsolved puzzle, wrapping round the set', () => {
    expect(nextUnsolvedPuzzle(puzzles, first, {})?.id).toBe(second)
    expect(nextUnsolvedPuzzle(puzzles, first, { [second]: { tries: 1, solved: 'x' } })?.id).toBe(
      third,
    )
    expect(nextUnsolvedPuzzle(puzzles, third, {})?.id).toBe(first)
    const allSolved = Object.fromEntries(
      puzzles.map((challenge) => [challenge.id, { tries: 1, solved: 'x' }]),
    )
    expect(nextUnsolvedPuzzle(puzzles, first, allSolved)?.id).toBe(second)
    expect(nextUnsolvedPuzzle(puzzles.slice(0, 1), first, {})).toBeUndefined()
  })

  it('keeps a solve another tab stored meanwhile', () => {
    const storage = memoryStorage()
    recordPuzzleStart(first!, storage)
    // Another tab solves the second puzzle.
    storage.values.set(
      PUZZLE_PROGRESS_KEY,
      JSON.stringify({
        ...JSON.parse(storage.values.get(PUZZLE_PROGRESS_KEY)!),
        [second!]: { tries: 1, solved: '2026-12-19' },
      }),
    )
    recordPuzzleStart(first!, storage)
    expect(JSON.parse(storage.values.get(PUZZLE_PROGRESS_KEY)!)).toEqual({
      [first!]: { tries: 2 },
      [second!]: { tries: 1, solved: '2026-12-19' },
    })
  })

  it('keeps progress for the page when storage is blocked', () => {
    const blocked = pageStorage(() => {
      throw new Error('blocked')
    })
    recordPuzzleStart(second!, blocked)
    expect(recordPuzzleSolved(second!, new Date(), blocked)).toEqual({ firstSolve: true, tries: 1 })
    expect(puzzleProgress(blocked)[second!]?.solved).toBeTruthy()
  })
})
