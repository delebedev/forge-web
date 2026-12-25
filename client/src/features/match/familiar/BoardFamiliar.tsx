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

/** Brings a signed-in player's oldest unread letter to their own board, once in a game. */
export function BoardFamiliar({ board }: { board: BoardSnapshot }) {
  const auth = useAuthSnapshot()
  const playerId = auth.guest ? undefined : auth.player?.id
  const matchId = board.currentMatchId
  const playing =
    board.turnNumber > 0 && board.prompt?.kind !== 'mulligan' && !board.gameOver && !board.outcome
  const [found, setFound] = useState<{ matchId: string; letter: PlayerLetter } | null>(null)

  useEffect(() => {
    if (!playerId || !matchId || !playing || hasVisited(matchId)) {
      return
    }
    const request = new AbortController()
    void oldestLetter(request.signal).then((letter) => {
      if (letter && !request.signal.aborted) {
        setFound({ matchId, letter })
      }
    })
    return () => request.abort()
  }, [playerId, matchId, playing])

  if (!playerId || found?.matchId !== matchId) {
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
