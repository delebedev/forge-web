import { ErrorBoundary } from '@sentry/react'
import { watchNearbyReports } from '@engine/runtime/nearby-health'
import { greStore } from '@engine/runtime/gre-store'
import { setReportingContext } from '@shared/observability/reporting'
import { createRoot } from 'react-dom/client'
import { RouterProvider, installRoutes } from '@shared/router'
import { featureGates } from '@shared/release/feature-gates'
import { liveRelease } from '@shared/release/live-release'
import { holdsUnsaved, updateOnMove } from './page-update'
import { resolveRoute } from './routes'
import { ShellRoot } from './ShellRoot'
import { AppCrashRecovery } from './AppCrashRecovery'
import { FeedbackDialog } from '@shared/ui/FeedbackDialog'
import { WhatsNewProvider } from '@features/whats-new/WhatsNewController'

liveRelease.keepWhile(holdsUnsaved)
installRoutes(resolveRoute, updateOnMove)

/** One React root for the whole app. */
export function mountApp(target: HTMLElement): void {
  featureGates.settle()
  watchNearbyReports()
  const updateReportingContext = () => setReportingContext(greStore.reportingContext())
  updateReportingContext()
  greStore.subscribe(updateReportingContext)
  createRoot(target).render(
    <>
      <ErrorBoundary fallback={<AppCrashRecovery />}>
        <RouterProvider>
          <WhatsNewProvider>
            <ShellRoot />
          </WhatsNewProvider>
        </RouterProvider>
      </ErrorBoundary>
      <FeedbackDialog />
    </>,
  )
}
