import { liveMatchMarkers, type LiveMatchMarkers } from '@engine/runtime/browser-match-marker'
import { greStore } from '@engine/runtime/gre-store'
import { attemptVisibility } from '@engine/runtime/page-visibility'
import { deckFormatFor, type TableFormat } from '@contract/table-wire'
import {
  ANALYTICS_RELEASE,
  statsId,
  trackBrowserLifecycle,
  type BrowserAnalyticsContext,
  type BrowserFailureOperation,
  type TableRole,
} from '@shared/observability/analytics'

const HIDDEN_EXITS_PER_MATCH = 5

/** The local page’s note, not the table’s save, seat credentials, or health counters. */
export class TablePageNote {
  private context?: BrowserAnalyticsContext
  private stopHidden?: () => void
  private hiddenExits = 0
  private activeOperation: () => BrowserFailureOperation | null = () => null
  private readonly markers: LiveMatchMarkers

  constructor(markers = liveMatchMarkers) {
    this.markers = markers
  }

  start(
    {
      ownedHost,
      format,
      ...facts
    }: {
      attemptId: string
      matchId: string
      format: TableFormat
      tableRole: TableRole
      tableSize?: number
      engineBuild?: string
      ownedHost?: true
    },
    activeOperation: () => BrowserFailureOperation | null = () => null,
  ): void {
    if (greStore.gameOver || (facts.tableRole === 'guest' && greStore.viewerOut)) {
      return
    }
    if (this.context?.attemptId === facts.attemptId) {
      this.markers.tableLinkReclaimed(facts.attemptId)
      return
    }
    this.stop()
    this.activeOperation = activeOperation
    this.hiddenExits = 0
    attemptVisibility.reset()
    const gameType = deckFormatFor(format)
    this.context = {
      ...facts,
      execution: 'browser',
      gameType,
      format,
      statsId: statsId(facts),
      frontendBuild: ANALYTICS_RELEASE,
    }
    this.markers.set(
      {
        ...facts,
        gameType,
        format,
        ownedHost,
        statsId: this.context.statsId,
        frontendBuild: ANALYTICS_RELEASE,
      },
      {
        read: () => greStore.matchNoteFacts(this.activeOperation()),
        subscribe: (listener) => greStore.watchMatchNote(listener),
      },
    )
    this.stopHidden = attemptVisibility.onHidden(() => {
      if (this.hiddenExits < HIDDEN_EXITS_PER_MATCH && this.report('hidden')) {
        this.hiddenExits++
      }
    })
  }

  changed = (): void => {
    if (this.context) {
      this.markers.noteChanged()
    }
  }

  private report(via: 'hidden' | 'pagehide' | 'left'): boolean {
    if (
      !this.context ||
      this.context.matchId !== greStore.currentMatchId ||
      !greStore.isBrowserBoardReady ||
      greStore.gameOver
    ) {
      return false
    }
    const state = greStore.matchExitState()
    trackBrowserLifecycle(via === 'left' ? 'left' : 'page-exit', this.context, {
      ...(via !== 'left' && { via }),
      ...state,
      ...greStore.matchNoteFacts(this.activeOperation(), state),
      ...this.markers.pageFacts(),
      board: greStore.matchBoardWeight,
    })
    return true
  }

  stop(via?: 'pagehide' | 'left'): void {
    const attemptId = this.context?.attemptId
    if (!attemptId) {
      return
    }
    if (via) {
      this.report(via)
    }
    this.stopHidden?.()
    this.stopHidden = undefined
    this.context = undefined
    if (via === 'pagehide') {
      this.markers.leavePage(attemptId)
    } else {
      this.markers.clear(attemptId)
    }
  }
}
