import { useMemo } from 'react'
import { greSession } from '@engine/runtime/gre-session'
import type { BoardSnapshot } from '@engine/runtime/snapshot'
import { authStore } from '@shared/auth/auth'
import { statsId } from '@shared/observability/analytics'
import { feedbackForm, prepareBugReport } from '@shared/feedback'

/** Opens the feedback form for this match, whose match id finds the stored game, and uploads the game so far. */
export function useBoardReport(board: BoardSnapshot): () => void {
  const reportContext = greSession.config
  // A table's game has no session, but every player's board has its id. A game that never started has only the session's.
  const matchId = board.currentMatchId || reportContext?.matchId
  const reportAccountId = authStore.player?.id
  return useMemo(() => {
    const prepared = prepareBugReport({
      source: 'board',
      accountId: reportAccountId,
      matchId,
      statsId: statsId({
        attemptId: reportContext?.attemptId,
        replayAttemptId: reportContext?.replayAttemptId,
      }),
      deckId: reportContext?.deckId,
      closeCategory: board.connectionClose?.category,
      closeCode: board.connectionClose?.code,
      connectionStatus: board.connected ? 'connected' : 'disconnected',
      execution: reportContext?.execution,
      attemptId: reportContext?.attemptId,
      frontendBuild: reportContext?.frontendBuild,
      engineBuild: reportContext?.engineBuild,
    })
    return () => {
      if (reportContext?.execution === 'browser') {
        void greSession.uploadBrowserReplay('feedback')
      }
      feedbackForm.open(prepared)
    }
  }, [
    board.connected,
    board.connectionClose?.category,
    board.connectionClose?.code,
    reportAccountId,
    reportContext?.attemptId,
    reportContext?.deckId,
    reportContext?.engineBuild,
    reportContext?.execution,
    reportContext?.frontendBuild,
    matchId,
    reportContext?.replayAttemptId,
  ])
}
