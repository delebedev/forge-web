import { describe, expect, it } from 'bun:test'
import { pageStorage } from '@shared/browser-storage'
import {
  DAILY_PUZZLE_COMPLETED_KEY,
  hasCompletedDailyPuzzle,
  markDailyPuzzleComplete,
} from './daily-progress'

function memoryStorage() {
  const values = new Map<string, string>()
  return {
    values,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
  }
}

describe('daily puzzle completion', () => {
  const id = 'today'

  it('completes only this puzzle on this UTC day, without double-counting its replacement', () => {
    const storage = memoryStorage()
    const day = new Date('2026-09-27T00:00:00Z')
    markDailyPuzzleComplete(id, new Date('2026-09-27T23:59:59Z'), storage)

    expect(storage.values.get(DAILY_PUZZLE_COMPLETED_KEY)).toBe('2026-09-27:today')
    expect(hasCompletedDailyPuzzle(id, day, storage)).toBe(true)
    expect(hasCompletedDailyPuzzle('replacement', day, storage)).toBe(false)
    expect(markDailyPuzzleComplete('replacement', day, storage)).toBe(1)
    expect(hasCompletedDailyPuzzle('replacement', day, storage)).toBe(true)
    expect(hasCompletedDailyPuzzle(id, new Date('2026-09-28T00:00:00Z'), storage)).toBe(false)
  })

  it('counts consecutive days as a streak and restarts after a gap', () => {
    const storage = memoryStorage()
    expect(markDailyPuzzleComplete(id, new Date('2026-09-27T08:00:00Z'), storage)).toBe(1)
    expect(markDailyPuzzleComplete(id, new Date('2026-09-27T20:00:00Z'), storage)).toBe(1)
    expect(markDailyPuzzleComplete(id, new Date('2026-09-28T01:00:00Z'), storage)).toBe(2)
    expect(markDailyPuzzleComplete(id, new Date('2026-09-29T23:00:00Z'), storage)).toBe(3)
    expect(markDailyPuzzleComplete(id, new Date('2026-09-28T23:00:00Z'), storage)).toBe(0)
    expect(hasCompletedDailyPuzzle(id, new Date('2026-09-29T23:00:00Z'), storage)).toBe(true)
    expect(markDailyPuzzleComplete(id, new Date('2026-01-01T12:00:00Z'), storage)).toBe(1)
    expect(hasCompletedDailyPuzzle(id, new Date('2026-01-01T12:00:00Z'), storage)).toBe(true)
    expect(markDailyPuzzleComplete(id, new Date('2026-10-01T12:00:00Z'), storage)).toBe(1)
  })

  it('keeps page-local completion when storage is blocked', () => {
    const blocked = pageStorage(() => {
      throw new Error('blocked')
    })
    const day = new Date('2026-10-01T12:00:00Z')

    expect(() => markDailyPuzzleComplete(id, day, blocked)).not.toThrow()
    expect(hasCompletedDailyPuzzle(id, day, blocked)).toBe(true)
  })
})
