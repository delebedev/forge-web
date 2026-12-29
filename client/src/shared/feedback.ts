import {
  ANALYTICS_RELEASE,
  analyticsTraffic,
  trackBugReportOpened,
} from './observability/analytics'
import { deviceId } from './device-id'
import type { GreCloseCategory } from '@engine/runtime/gre-frame-source'

const TALLY_FORM = 'https://tally.so/r/pbGADP'
const TALLY_FRAME = 'https://tally.so/embed/pbGADP'

export function productionFeedbackEnabled(): boolean {
  return typeof window !== 'undefined' && window.location?.origin === 'https://forgeweb.app'
}

export type BugReportContext = {
  source: 'sidebar' | 'header' | 'board'
  accountId?: string
  matchId?: string
  statsId?: string
  deckId?: string
  closeCategory?: GreCloseCategory
  closeCode?: number
  connectionStatus?: 'connected' | 'disconnected'
  execution?: 'browser'
  attemptId?: string
  frontendBuild?: string
  engineBuild?: string
}

export type BugReport = BugReportContext & { reportId: string; url: string }

export function prepareBugReport(context: BugReportContext): BugReport {
  const reportId = crypto.randomUUID()
  if (!productionFeedbackEnabled()) {
    return { ...context, reportId, url: '/about#contact-title' }
  }
  const params = new URLSearchParams({
    report_id: reportId,
    release: ANALYTICS_RELEASE,
    source: context.source,
    traffic: analyticsTraffic(),
    device_id: deviceId(),
  })
  if (context.accountId) {
    params.set('account_id', context.accountId)
  }
  if (context.matchId) {
    params.set('match_id', context.matchId)
  }
  if (context.execution) {
    params.set('execution', context.execution)
  }
  if (context.attemptId) {
    params.set('attempt_id', context.attemptId)
  }
  if (context.frontendBuild) {
    params.set('frontend_build', context.frontendBuild)
  }
  if (context.engineBuild) {
    params.set('engine_build', context.engineBuild)
  }
  if (context.deckId) {
    params.set('deck_id', context.deckId)
  }
  return { ...context, reportId, url: `${TALLY_FORM}?${params}` }
}

export function trackBugReportOpen(report: BugReport): void {
  if (!productionFeedbackEnabled()) {
    return
  }
  trackBugReportOpened({
    reportId: report.reportId,
    source: report.source,
    accountId: report.accountId,
    statsId: report.statsId,
    deckId: report.deckId,
    closeCategory: report.closeCategory,
    closeCode: report.closeCode,
    connectionStatus: report.connectionStatus,
  })
}

/** The same form for a frame on our page; null where reports are not sent. */
export function feedbackFrameUrl(report: BugReport): string | null {
  if (!report.url.startsWith(TALLY_FORM)) {
    return null
  }
  return `${TALLY_FRAME}${report.url.slice(TALLY_FORM.length)}&alignLeft=1&hideTitle=1&transparentBackground=1`
}

let openReport: BugReport | null = null
const listeners = new Set<() => void>()

/** The report being written in the feedback dialog (`FeedbackDialog.tsx`). */
export const feedbackForm = {
  snapshot: () => openReport,
  subscribe(listener: () => void) {
    listeners.add(listener)
    return () => listeners.delete(listener)
  },
  open(report: BugReport) {
    trackBugReportOpen(report)
    setOpenReport(report)
  },
  close: () => setOpenReport(null),
}

function setOpenReport(report: BugReport | null): void {
  openReport = report
  for (const listener of listeners) {
    listener()
  }
}

export function createBugReport(context: BugReportContext): BugReport {
  const report = prepareBugReport(context)
  trackBugReportOpen(report)
  return report
}
