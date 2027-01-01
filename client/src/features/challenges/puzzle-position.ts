import { authoredPuzzle, isAuthoredPuzzleId, type AuthoredPuzzle } from '@contract/authored-puzzle'
import { liveRelease } from '@shared/release/live-release'

export type PuzzlePosition = { puzzle: AuthoredPuzzle; text: string }

const FIXTURE_TIMEOUT_MS = 8000
const openings = new Map<string, Promise<PuzzlePosition>>()

export function savedPuzzlePosition(id: string, text: string): PuzzlePosition {
  return { puzzle: authoredPuzzle(id, text), text }
}

async function fetchPosition(id: string): Promise<PuzzlePosition> {
  if (!isAuthoredPuzzleId(id)) {
    throw new Error('This puzzle is not available.')
  }
  try {
    const response = await fetch(`/api/puzzles/${id}`, {
      credentials: 'omit',
      signal: AbortSignal.timeout(FIXTURE_TIMEOUT_MS),
    })
    if (response.status === 404) {
      void liveRelease.pageFailed()
    }
    if (response.ok) {
      return savedPuzzlePosition(id, await response.text())
    }
  } catch {
    // Keep transient transport and decoding errors on the same retry surface.
  }
  throw new Error('The puzzle could not be loaded.')
}

/** Successful openings are immutable. Failed requests, including future IDs, can be retried. */
export function loadPuzzlePosition(id: string): Promise<PuzzlePosition> {
  let opening = openings.get(id)
  if (!opening) {
    opening = fetchPosition(id)
    openings.set(id, opening)
    void opening.catch(() => openings.delete(id))
  }
  return opening
}
