import { beforeEach, describe, expect, it } from 'bun:test'
import { BROWSER_CHALLENGES } from './browser-challenges'
import {
  PUZZLE_PROGRESS_KEY,
  nextUnsolvedPuzzle,
  puzzleProgress,
  recordPuzzleSolved,
  recordPuzzleStart,
  resetPuzzleProgressForTest,
} from './puzzle-progress'

function memoryStorage() {
  const values = new Map<string, string>()
  return {
    values,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
  }
}

const [first, second, third] = BROWSER_CHALLENGES.map((challenge) => challenge.id)

describe('puzzle progress', () => {
  beforeEach(resetPuzzleProgressForTest)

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

    resetPuzzleProgressForTest()
    expect(JSON.parse(storage.values.get(PUZZLE_PROGRESS_KEY)!)).toEqual({
      [first!]: { tries: 3, solved: '2026-12-19' },
    })
    expect(puzzleProgress(storage)[first!]?.solved).toBe('2026-12-19')
  })

  it('offers the next unsolved puzzle, wrapping round the set', () => {
    expect(nextUnsolvedPuzzle(first!, {}).id).toBe(second!)
    expect(nextUnsolvedPuzzle(first!, { [second!]: { tries: 1, solved: 'x' } }).id).toBe(third!)
    const last = BROWSER_CHALLENGES.at(-1)!.id
    expect(nextUnsolvedPuzzle(last, {}).id).toBe(first!)
    const allSolved = Object.fromEntries(
      BROWSER_CHALLENGES.map((challenge) => [challenge.id, { tries: 1, solved: 'x' }]),
    )
    expect(nextUnsolvedPuzzle(first!, allSolved).id).toBe(second!)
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
    const blocked = {
      getItem: () => {
        throw new Error('blocked')
      },
      setItem: () => {
        throw new Error('blocked')
      },
    }
    recordPuzzleStart(second!, blocked)
    expect(recordPuzzleSolved(second!, new Date(), blocked)).toEqual({ firstSolve: true, tries: 1 })
    expect(puzzleProgress(blocked)[second!]?.solved).toBeTruthy()
  })
})
