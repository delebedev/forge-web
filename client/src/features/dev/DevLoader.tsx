/**
 * Launch /dev/game and /dev/puzzle/:puzzleId in development and board-review builds.
 * In board-review mode, ?review starts with seed 42 and returns to /dev/board.
 * The normal browser session owns the match after this launch.
 */

import { useEffect, useState } from 'react'
import { devDefaultGreStartConfig, puzzleToGreStartConfig } from '@engine/runtime/gre-launch'
import { requestBrowserStart } from '@engine/runtime/browser-start-gate'
import { fetchDevPuzzle } from '@features/challenges/model/challenge'
import styles from './DevLoader.module.css'

export function DevLoader({
  puzzleId: puzzleIdProp,
  deckQuery,
}: {
  puzzleId?: string
  deckQuery?: string
}) {
  // Props may not be populated if router state hasn't synced yet on first
  // render — parse the URL directly as a reliable fallback.
  const pathMatch = location.pathname.match(/^\/dev\/puzzle\/(.+)$/)
  const puzzleId = puzzleIdProp || pathMatch?.[1] || undefined

  const [status, setStatus] = useState('Initializing…')
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false

    async function boot(): Promise<void> {
      const review =
        import.meta.env.MODE === 'board-review' &&
        new URLSearchParams(location.search).has('review')
          ? { seed: 42, returnPath: '/dev/board' }
          : {}
      try {
        if (puzzleId) {
          setStatus(`Loading puzzle ${puzzleId}…`)
          const puzzle = await fetchDevPuzzle(puzzleId)
          if (!puzzle) {
            throw new Error('Puzzle content is unavailable')
          }
          if (!cancelled) {
            await requestBrowserStart({
              ...puzzleToGreStartConfig(puzzleId, puzzle.challenge),
              ...review,
              puzzleText: puzzle.text,
            })
          }
        } else {
          setStatus('Starting constructed game…')
          await requestBrowserStart({ ...devDefaultGreStartConfig(deckQuery), ...review })
        }
      } catch (e: unknown) {
        if (!cancelled) {
          setError(e instanceof Error ? e.message : String(e))
        }
      }
    }

    void boot()
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return (
    <div className={styles.devLoader}>
      {error ? (
        <>
          <p className={styles.error}>{error}</p>
          <p className={styles.hint}>
            puzzleId={puzzleId ?? '(none)'} deck={deckQuery ?? '(default)'}
          </p>
        </>
      ) : (
        <p>{status}</p>
      )}
    </div>
  )
}
