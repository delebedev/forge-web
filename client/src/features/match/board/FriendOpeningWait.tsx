/**
 * The wait for a friend's opening hand. Forge asks the players about their opening hands one at a time, so at a
 * friend table one player waits while the other decides; the waiting player gets a panel where their own opening
 * hand is asked, with time that visibly passes, so the board never looks frozen.
 *
 * A game against the AI has no such wait worth showing: the AI answers at once.
 */
import { useEffect, useMemo, useState } from 'react'
import { sessionStore } from '@shared/browser-storage'
import type { PromptBinding } from '@engine/runtime/prompts/family'
import type { BoardSnapshot } from '@engine/runtime/snapshot'
import { thinkingInputOf } from './opponent-thinking'
import styles from './FriendOpeningWait.module.css'

/** Before the first turn, the viewer has a hand and nothing to answer: the friend is deciding. */
export function waitingForFriendOpening(board: BoardSnapshot): boolean {
  const { live, awaitingPlayer } = thinkingInputOf(board, true)
  return live && !awaitingPlayer && board.turnNumber === 0 && board.hand.length > 0
}

/**
 * The match whose opening hand this tab kept, so a remount or a reload before the first turn still says so. One slot:
 * a later match replaces it, and it clears once play starts.
 */
const KEPT_KEY = 'forge-web.friend-opening-kept'

export function keptOpeningIn(): string | null {
  return sessionStore.getItem(KEPT_KEY)
}

function recordKept(matchId: string | null): void {
  if (matchId === null) {
    sessionStore.removeItem(KEPT_KEY)
  } else {
    sessionStore.setItem(KEPT_KEY, matchId)
  }
}

/**
 * Whether the viewer's last opening-hand answer was a keep. The binding is returned with its keep and mulligan
 * recorded, so the board passes this one to the prompt. A London keep's bottom cards come after the keep itself.
 */
export function useKeptHand(
  binding: PromptBinding | null,
  turnNumber: number,
  matchId: string,
): [PromptBinding | null, boolean] {
  const [keptIn, setKeptIn] = useState(keptOpeningIn)
  const started = turnNumber > 0
  useEffect(() => {
    if (started) {
      recordKept(null)
      setKeptIn(null)
    }
  }, [started])
  const recorded = useMemo((): PromptBinding | null => {
    if (binding?.kind !== 'mulligan' || !binding.controls) {
      return binding
    }
    const controls = binding.controls
    const setKept = (kept: boolean) => {
      const value = kept ? matchId : null
      recordKept(value)
      setKeptIn(value)
    }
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
  }, [binding, matchId])
  return [recorded, !started && keptIn === matchId]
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

/** Players answer one at a time and the board does not say whose turn it is, so only a single other player is named. */
export function openingWaitText(kept: boolean, others?: readonly string[]) {
  const many = !!others && others.length > 1
  return {
    heading: many
      ? 'The other players are choosing their opening hands'
      : `${others?.[0] ?? 'Your friend'} is choosing their opening hand`,
    detail: kept
      ? many
        ? 'The game starts when everyone is done.'
        : 'The game starts when they’re done.'
      : many
        ? 'You choose yours when your turn comes.'
        : 'You choose yours next.',
  }
}

export function FriendOpeningWait({
  kept,
  others,
}: {
  kept: boolean
  /** The other people at a private table, by name. */
  others?: readonly string[]
}) {
  const { heading, detail } = openingWaitText(kept, others)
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
        <h2 id="friend-opening-wait">{heading}</h2>
        <p>{detail}</p>
      </div>
      <p className={styles.elapsed}>
        <span className={styles.mark} aria-hidden="true" />
        Waiting <time>{formatWait(seconds)}</time>
      </p>
    </section>
  )
}
