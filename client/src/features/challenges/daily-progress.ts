import { localStore } from '@shared/browser-storage'
export const DAILY_PUZZLE_COMPLETED_KEY = 'forge:daily-puzzle:completed'

type DailyStorage = Pick<Storage, 'getItem' | 'setItem'>

export function utcDay(date = new Date()): string {
  return date.toISOString().slice(0, 10)
}

export function hasCompletedDailyPuzzle(
  date = new Date(),
  storage: DailyStorage = localStore,
): boolean {
  return storage.getItem(DAILY_PUZZLE_COMPLETED_KEY) === utcDay(date)
}

/** Marks today's daily solved; the answer is the streak of consecutive UTC days it now makes. */
export function markDailyPuzzleComplete(
  date = new Date(),
  storage: DailyStorage = localStore,
): number {
  const day = utcDay(date)
  const previous = readStreak(storage)
  const tomorrow = utcDay(new Date(date.getTime() + 86_400_000))
  if (previous.day === tomorrow) {
    return 0
  }
  const yesterday = utcDay(new Date(date.getTime() - 86_400_000))
  const streak =
    previous.day === day ? previous.count : previous.day === yesterday ? previous.count + 1 : 1
  storage.setItem(DAILY_PUZZLE_COMPLETED_KEY, day)
  storage.setItem(DAILY_PUZZLE_STREAK_KEY, `${day}:${streak}`)
  return streak
}

export const DAILY_PUZZLE_STREAK_KEY = 'forge:daily-puzzle:streak'

function readStreak(storage: DailyStorage): { day: string; count: number } {
  const [day = '', count = ''] = (storage.getItem(DAILY_PUZZLE_STREAK_KEY) ?? '').split(':')
  return { day, count: Number(count) || 0 }
}
