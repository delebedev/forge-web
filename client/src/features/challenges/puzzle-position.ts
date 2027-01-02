import {
  authoredPuzzle,
  isAuthoredPuzzleId,
  puzzleText,
  type AuthoredPuzzle,
} from '@contract/authored-puzzle'
import { PuzzleSchema } from '@contract/wire-schemas'
import { readJson } from '@shared/api/decoding'

export type PuzzlePosition = { puzzle: AuthoredPuzzle; text: string }

const POSITION_TIMEOUT_MS = 8000

export function savedPuzzlePosition(id: string, text: string): PuzzlePosition {
  return { puzzle: authoredPuzzle(id, text), text }
}

export async function loadPuzzlePosition(id: string): Promise<PuzzlePosition> {
  if (!isAuthoredPuzzleId(id)) {
    throw new Error('This puzzle is not available.')
  }
  try {
    const response = await fetch(`/api/puzzles/${id}`, {
      credentials: 'omit',
      signal: AbortSignal.timeout(POSITION_TIMEOUT_MS),
    })
    if (response.ok) {
      const puzzle = await readJson(response, PuzzleSchema)
      return { puzzle, text: puzzleText(puzzle) }
    }
  } catch {
    // Keep transient transport and decoding errors on the same retry surface.
  }
  throw new Error('The puzzle could not be loaded.')
}
