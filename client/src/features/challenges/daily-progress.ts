export const DAILY_PUZZLE_COMPLETED_KEY = 'forge:daily-puzzle:completed'

type DailyStorage = Pick<Storage, 'getItem' | 'setItem'>

let completedThisPage = ''

export function utcDay(date = new Date()): string {
  return date.toISOString().slice(0, 10)
}

export function hasCompletedDailyPuzzle(
  date = new Date(),
  storage: DailyStorage | null = browserStorage(),
): boolean {
  const day = utcDay(date)
  if (completedThisPage === day) {
    return true
  }
  try {
    return storage?.getItem(DAILY_PUZZLE_COMPLETED_KEY) === day
  } catch {
    return false
  }
}

/** Marks today's daily solved; the answer is the streak of consecutive UTC days it now makes. */
export function markDailyPuzzleComplete(
  date = new Date(),
  storage: DailyStorage | null = browserStorage(),
): number {
  const day = utcDay(date)
  const previous = readStreak(storage)
  const yesterday = utcDay(new Date(date.getTime() - 86_400_000))
  const streak =
    previous.day === day ? previous.count : previous.day === yesterday ? previous.count + 1 : 1
  completedThisPage = day
  streakThisPage = `${day}:${streak}`
  try {
    storage?.setItem(DAILY_PUZZLE_COMPLETED_KEY, day)
    storage?.setItem(DAILY_PUZZLE_STREAK_KEY, streakThisPage)
  } catch {
    // The current page still remembers completion when browser storage is unavailable.
  }
  return streak
}

export const DAILY_PUZZLE_STREAK_KEY = 'forge:daily-puzzle:streak'
let streakThisPage = ''

function readStreak(storage: DailyStorage | null): { day: string; count: number } {
  let value = streakThisPage
  try {
    value = storage ? (storage.getItem(DAILY_PUZZLE_STREAK_KEY) ?? '') : streakThisPage
  } catch {
    // Blocked storage: only this page's streak is known.
  }
  const [day = '', count = ''] = value.split(':')
  return { day, count: Number(count) || 0 }
}

function browserStorage(): DailyStorage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage
  } catch {
    return null
  }
}
