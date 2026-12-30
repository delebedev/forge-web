import { lazy, Suspense, useEffect, useState, type ComponentType } from 'react'
import type { PlayerLetter } from '@contract/wire-schemas'
import type { BoardSnapshot } from '@engine/runtime/snapshot'
import { useAuthSnapshot } from '@shared/auth/hooks'
import type { VisitProps } from './Visit'
import { hasVisited, markRead, oldestLetter, rememberVisit } from './letters'

// His code and pictures are fetched only when a letter waits.
const Visit = lazy<ComponentType<VisitProps>>(() =>
  import('./Visit').catch(() => ({ default: () => null })),
)

/** Nothing is on its way anywhere, so a runner on the table is not one more thing to follow. */
const isCalm = (board: BoardSnapshot) =>
  board.stack.length === 0 && !board.presentation?.lagging && board.phaseName !== 'Combat'

/** Brings the oldest unread letter to this browser or its account to the player's own board, once in a game. */
export function BoardFamiliar({ board }: { board: BoardSnapshot }) {
  const auth = useAuthSnapshot()
  // Until it is known who is signed in, a letter to them would be missed.
  const reader = auth.ready ? (auth.player?.id ?? 'signed out') : null
  const matchId = board.currentMatchId
  const playing =
    board.turnNumber > 0 && board.prompt?.kind !== 'mulligan' && !board.gameOver && !board.outcome
  const [found, setFound] = useState<{
    matchId: string
    reader: string
    letter: PlayerLetter
  } | null>(null)

  useEffect(() => {
    if (!reader || !matchId || !playing || hasVisited(matchId)) {
      return
    }
    const request = new AbortController()
    void oldestLetter(request.signal).then((letter) => {
      if (letter && !request.signal.aborted) {
        setFound({ matchId, reader, letter })
      }
    })
    return () => request.abort()
  }, [reader, matchId, playing])

  // A letter to one account is not shown to the next.
  if (found?.matchId !== matchId || found.reader !== reader) {
    return null
  }
  return (
    <Suspense fallback={null}>
      <Visit
        key={matchId}
        letter={found.letter}
        calm={playing && isCalm(board)}
        over={!playing}
        onArrive={() => rememberVisit(matchId)}
        onRead={() => void markRead(found.letter.id)}
        onGone={() => setFound((now) => (now?.matchId === matchId ? null : now))}
      />
    </Suspense>
  )
}
