import { useMemo } from 'react'
import { greSession } from '@engine/runtime/gre-session'
import type { BoardSnapshot } from '@engine/runtime/snapshot'
import { authStore } from '@shared/auth/auth'
import { prepareBugReport, trackBugReportOpen } from '@shared/feedback'

export function useBoardReport(board: BoardSnapshot) {
  const reportContext = greSession.config
  const reportAccountId = authStore.player?.id
  return useMemo(() => {
    const prepared = prepareBugReport({
      source: 'board',
      accountId: reportAccountId,
      matchId: reportContext?.matchId,
      deckId: reportContext?.deckId,
      closeCategory: board.connectionClose?.category,
      closeCode: board.connectionClose?.code,
      connectionStatus: board.connected ? 'connected' : 'disconnected',
      execution: reportContext?.execution,
      attemptId: reportContext?.attemptId,
      frontendBuild: reportContext?.frontendBuild,
      engineBuild: reportContext?.engineBuild,
    })
    return {
      url: prepared.url,
      onOpen: () => {
        if (reportContext?.execution === 'browser') {
          void greSession.uploadBrowserReplay('feedback', prepared.reportId)
        }
        trackBugReportOpen(prepared)
      },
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
    reportContext?.matchId,
  ])
}
