import { BROWSER_CHALLENGES } from './browser-challenges'

/** Which bundled puzzles this device has solved, and the tries each took. Kept in local storage only. */
export const PUZZLE_PROGRESS_KEY = 'forge:puzzles:progress'

type ProgressStorage = Pick<Storage, 'getItem' | 'setItem'>
/** Tries counts starts until the first solve; `solved` is the UTC day of that solve. */
export type PuzzleRecord = { tries: number; solved?: string }
export type PuzzleProgress = Record<string, PuzzleRecord>

let pageProgress: PuzzleProgress | null = null

export function puzzleProgress(storage: ProgressStorage | null = browserStorage()): PuzzleProgress {
  if (pageProgress) {
    return pageProgress
  }
  try {
    const parsed: unknown = JSON.parse(storage?.getItem(PUZZLE_PROGRESS_KEY) ?? '{}')
    pageProgress = parsed && typeof parsed === 'object' ? (parsed as PuzzleProgress) : {}
  } catch {
    pageProgress = {}
  }
  return pageProgress
}

/** A new try at a puzzle: opening it or retrying. Tries stop counting once it is solved. */
export function recordPuzzleStart(
  id: string,
  storage: ProgressStorage | null = browserStorage(),
): void {
  const progress = puzzleProgress(storage)
  const record = progress[id] ?? { tries: 0 }
  if (record.solved) {
    return
  }
  save({ ...progress, [id]: { tries: record.tries + 1 } }, storage)
}

/** Marks a puzzle solved; the answer says whether this was its first solve and how many tries it took. */
export function recordPuzzleSolved(
  id: string,
  date = new Date(),
  storage: ProgressStorage | null = browserStorage(),
): { firstSolve: boolean; tries: number } {
  const progress = puzzleProgress(storage)
  const record = progress[id] ?? { tries: 1 }
  if (record.solved) {
    return { firstSolve: false, tries: record.tries }
  }
  const tries = Math.max(1, record.tries)
  save({ ...progress, [id]: { tries, solved: date.toISOString().slice(0, 10) } }, storage)
  return { firstSolve: true, tries }
}

/** The next bundled puzzle after `id` this device has not solved; with every one solved, simply the next. */
export function nextUnsolvedPuzzle(id: string, progress: PuzzleProgress = puzzleProgress()) {
  const start = BROWSER_CHALLENGES.findIndex((challenge) => challenge.id === id)
  for (let step = 1; step <= BROWSER_CHALLENGES.length; step += 1) {
    const candidate = BROWSER_CHALLENGES[(start + step) % BROWSER_CHALLENGES.length]!
    if (candidate.id !== id && !progress[candidate.id]?.solved) {
      return candidate
    }
  }
  return BROWSER_CHALLENGES[(start + 1) % BROWSER_CHALLENGES.length]!
}

function save(progress: PuzzleProgress, storage: ProgressStorage | null): void {
  pageProgress = progress
  try {
    storage?.setItem(PUZZLE_PROGRESS_KEY, JSON.stringify(progress))
  } catch {
    // The page still remembers progress when browser storage is unavailable.
  }
}

function browserStorage(): ProgressStorage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage
  } catch {
    return null
  }
}

/** Test seam: forget the page's copy so the next read comes from storage. */
export function resetPuzzleProgressForTest(): void {
  pageProgress = null
}
