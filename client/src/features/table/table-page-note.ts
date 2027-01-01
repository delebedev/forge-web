import { GameTrace } from '@engine/runtime/game-trace'
import type { TableTraceMessage } from '@contract/game-health'
import type { TableHealth } from './table-health'
import { liveMatchMarkers, type LiveMatchMarkers } from '@engine/runtime/browser-match-marker'
import { greStore } from '@engine/runtime/gre-store'
import { attemptVisibility } from '@engine/runtime/page-visibility'
import { deckFormatFor, type TableFormat, type TableState } from '@contract/table-wire'
import { HostRestoreTrace } from './host-restore-trace'
import { waitingForFriendOpening } from '@features/match/board/FriendOpeningWait'
import { thinkingInputOf } from '@features/match/board/opponent-thinking'
import type { AnswerIssue } from './guest-answers'
import {
  ANALYTICS_RELEASE,
  statsId,
  trackBrowserLifecycle,
  type BrowserAnalyticsContext,
  type BrowserFailureOperation,
  type TableRole,
} from '@shared/observability/analytics'

const HIDDEN_EXITS_PER_MATCH = 5

function guestBoardUsable(): boolean {
  const board = greStore.snapshot()
  const { live, awaitingPlayer, presenting } = thinkingInputOf(board, true)
  if (!live || presenting) {
    return false
  }
  if (awaitingPlayer) {
    return !!greStore.decisionHorizon && board.prompt?.kind !== 'unsupported'
  }
  const deciding = board.decisionSeatId || board.prioritySeatId
  return (deciding > 0 && deciding !== board.viewerSeatId) || waitingForFriendOpening(board)
}

/** The local page’s note, not the table’s save, seat credentials, or health counters. */
export class TablePageNote {
  private context?: BrowserAnalyticsContext
  private stopHidden?: () => void
  private hiddenExits = 0
  private activeOperation: () => BrowserFailureOperation | null = () => null
  private readonly markers: LiveMatchMarkers

  private trace?: GameTrace
  private restore?: HostRestoreTrace
  private stopGuestBoard?: () => void
  private readonly opened = performance.now()
  private readonly health: TableHealth

  constructor(health: TableHealth, markers = liveMatchMarkers) {
    this.health = health
    this.markers = markers
  }

  beginRestore(format: TableFormat, table: TableState | null) {
    this.stop()
    const navigation = performance.getEntriesByType?.('navigation')[0] as
      PerformanceNavigationTiming | undefined
    return (this.restore = new HostRestoreTrace(
      format,
      table,
      navigation?.type === 'reload' ? 'reload' : 'return',
    ))
  }

  handover = () => {
    if (this.restore) {
      this.restore.handover()
    } else {
      this.trace?.handover()
    }
  }

  start(
    {
      ownedHost,
      seat,
      format,
      play,
      hostRestoreRef,
      freshGuestReturn,
      ...deal
    }: {
      matchId: string
      format: TableFormat
      tableRole: TableRole
      tableSize?: number
      engineBuild?: string
      ownedHost?: true
      seat: number
      play: TableTraceMessage['play']
      hostRestoreRef?: string
      freshGuestReturn?: boolean
    },
    activeOperation: () => BrowserFailureOperation | null = () => null,
  ): void {
    if (greStore.gameOver || (deal.tableRole === 'guest' && greStore.viewerOut)) {
      return
    }
    const facts = { ...deal, attemptId: this.health.attemptId }
    if (this.context?.attemptId === facts.attemptId) {
      this.trace?.returningToHost(hostRestoreRef, freshGuestReturn ? this.opened : undefined)
      this.trace?.rejoining()
      if (deal.tableRole === 'guest') {
        this.watchGuestBoard()
      }
      this.markers.tableLinkReclaimed(facts.attemptId)
      return
    }
    const restored = deal.tableRole === 'host' ? this.restore?.boardTrace : undefined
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
    this.trace =
      restored ??
      new GameTrace(
        {
          matchId: facts.matchId,
          role: facts.tableRole,
          game_type: format,
          play,
          seat,
          people: this.health.people,
          seats: facts.tableSize,
          route: () => this.health.link?.route,
          ...(deal.tableRole === 'guest' && { usableBoard: guestBoardUsable }),
        },
        greStore,
      )
    if (hostRestoreRef) {
      this.trace.returningToHost(hostRestoreRef, freshGuestReturn ? this.opened : undefined)
    }
    if (deal.tableRole === 'guest') {
      this.watchGuestBoard()
    } else {
      this.trace.observe()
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
        subscribe: (listener) =>
          greStore.watchMatchNote(() => {
            this.trace?.observe()
            listener()
          }),
      },
    )
    this.stopHidden = attemptVisibility.onHidden(() => {
      this.trace?.hidden()
      if (this.hiddenExits < HIDDEN_EXITS_PER_MATCH && this.report('hidden')) {
        this.hiddenExits++
      }
    })
  }

  interrupted() {
    if (this.context?.tableRole === 'guest') {
      this.trace?.interrupted()
      this.stopGuestBoard?.()
      this.stopGuestBoard = undefined
    }
  }

  /** Read projection changes even if a turn or local decision hasn't changed. Only while joining. */
  private watchGuestBoard() {
    this.stopGuestBoard?.()
    const trace = this.trace
    this.stopGuestBoard =
      trace && !trace.observe()
        ? greStore.subscribe(() => {
            if (trace.observe()) {
              this.stopGuestBoard?.()
              this.stopGuestBoard = undefined
            }
          })
        : undefined
  }

  answerIssue(issue: AnswerIssue, waitMs?: number) {
    this.trace?.answerIssue(issue, waitMs)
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
    this.stopGuestBoard?.()
    this.stopGuestBoard = undefined
    this.restore?.finish('unfinished', via === 'pagehide' ? 'page-left' : 'stopped')
    this.restore = undefined
    const attemptId = this.context?.attemptId
    if (!attemptId) {
      return
    }
    if (via) {
      this.report(via)
    }
    const exit =
      via === 'pagehide' && this.context?.tableRole === 'host'
        ? {
            working_on: greStore.matchNoteFacts(this.activeOperation(), undefined).workingOn,
            waiting_on: greStore.matchExitState().waitingOn,
          }
        : undefined
    this.trace?.stop(via, exit)
    this.trace = undefined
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
