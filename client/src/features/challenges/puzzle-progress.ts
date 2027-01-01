import { localStore } from '@shared/browser-storage'
import type { PuzzleCard } from '@contract/wire-schemas'

/** Which puzzles this device has solved, and the tries each took. Kept in local storage only. */
export const PUZZLE_PROGRESS_KEY = 'forge:puzzles:progress'

type ProgressStorage = Pick<Storage, 'getItem' | 'setItem'>
/** Tries counts starts until the first solve; `solved` is the UTC day of that solve. */
export type PuzzleRecord = { tries: number; solved?: string }
export type PuzzleProgress = Record<string, PuzzleRecord>

/** Read from storage on every call, so a save never overwrites what another tab stored meanwhile. */
export function puzzleProgress(storage: ProgressStorage = localStore): PuzzleProgress {
  try {
    const parsed: unknown = JSON.parse(storage.getItem(PUZZLE_PROGRESS_KEY) ?? '{}')
    return parsed && typeof parsed === 'object' ? (parsed as PuzzleProgress) : {}
  } catch {
    return {}
  }
}

/** A new try at a puzzle: opening it or retrying. Tries stop counting once it is solved. */
export function recordPuzzleStart(id: string, storage: ProgressStorage = localStore): void {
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
  storage: ProgressStorage = localStore,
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

/** The next puzzle after `id` this device has not solved; with every one solved, simply the next. */
export function nextUnsolvedPuzzle(
  puzzles: readonly PuzzleCard[],
  id: string,
  progress: PuzzleProgress = puzzleProgress(),
) {
  const start = puzzles.findIndex((challenge) => challenge.id === id)
  for (let step = 1; step <= puzzles.length; step += 1) {
    const candidate = puzzles[(start + step) % puzzles.length]!
    if (candidate.id !== id && !progress[candidate.id]?.solved) {
      return candidate
    }
  }
  return puzzles[(start + 1) % puzzles.length]!
}

function save(progress: PuzzleProgress, storage: ProgressStorage): void {
  storage.setItem(PUZZLE_PROGRESS_KEY, JSON.stringify(progress))
}
