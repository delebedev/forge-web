/**
 * The wait for a friend's opening hand. Forge asks the players about their opening hands one at a time, so at a
 * friend table one player waits while the other decides; the waiting player gets a panel where their own opening
 * hand is asked, with time that visibly passes, so the board never looks frozen.
 *
 * A game against the AI has no such wait worth showing: the AI answers at once.
 */
import { useEffect, useMemo, useState } from 'react'
import type { PromptBinding } from '@engine/runtime/prompts/family'
import type { BoardSnapshot } from '@engine/runtime/snapshot'
import { viewerHasDecision } from './board-derive'
import styles from './FriendOpeningWait.module.css'

/** Before the first turn, the viewer has a hand and nothing to answer: the friend is deciding. */
export function waitingForFriendOpening(board: BoardSnapshot): boolean {
  return (
    board.connected &&
    !board.connectionClose &&
    !board.gameOver &&
    !board.status.includes('error') &&
    board.gameStateId > 0 &&
    board.turnNumber === 0 &&
    board.hand.length > 0 &&
    !viewerHasDecision(board)
  )
}

/**
 * Whether the viewer's last opening-hand answer was a keep. The binding is returned with its keep and mulligan
 * recorded, so the board passes this one to the prompt. A London keep's bottom cards come after the keep itself.
 */
export function useKeptHand(
  binding: PromptBinding | null,
  turnNumber: number,
): [PromptBinding | null, boolean] {
  const [kept, setKept] = useState(false)
  const started = turnNumber > 0
  useEffect(() => {
    if (started) {
      setKept(false)
    }
  }, [started])
  const recorded = useMemo((): PromptBinding | null => {
    if (binding?.kind !== 'mulligan' || !binding.controls) {
      return binding
    }
    const controls = binding.controls
    return {
      ...binding,
      controls: {
        keep: async () => {
          const sent = await controls.keep()
          if (sent) {
            setKept(true)
          }
          return sent
        },
        mulligan: async () => {
          const sent = await controls.mulligan()
          if (sent) {
            setKept(false)
          }
          return sent
        },
      },
    }
  }, [binding])
  return [recorded, kept]
}

/** Whole seconds since mount, counted up once a second. */
function useElapsedSeconds(): number {
  const [started] = useState(() => performance.now())
  const [seconds, setSeconds] = useState(0)
  useEffect(() => {
    const timer = setInterval(
      () => setSeconds(Math.floor((performance.now() - started) / 1000)),
      1000,
    )
    return () => clearInterval(timer)
  }, [started])
  return seconds
}

export function formatWait(seconds: number): string {
  const minutes = Math.floor(seconds / 60)
  return `${minutes}:${String(seconds % 60).padStart(2, '0')}`
}

export function FriendOpeningWait({ kept }: { kept: boolean }) {
  const seconds = useElapsedSeconds()
  return (
    <section
      className={styles.panel}
      data-opening-wait={kept ? 'kept' : 'next'}
      aria-labelledby="friend-opening-wait"
    >
      {/* The status names the wait once; the ticking time stays out of it so it is not read out every second. */}
      <div role="status">
        {kept && <p className={styles.kept}>Hand kept</p>}
        <h2 id="friend-opening-wait">Your friend is choosing their opening hand</h2>
        <p>{kept ? 'The game starts when they’re done.' : 'You choose yours next.'}</p>
      </div>
      <p className={styles.elapsed}>
        <span className={styles.mark} aria-hidden="true" />
        Waiting <time>{formatWait(seconds)}</time>
      </p>
    </section>
  )
}
