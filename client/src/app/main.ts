import './app.css'
import '@shared/cards/mana.css'
import '@shell/public-theme.css'
import { initReporting, reportBootstrapFailure } from '@shared/observability/reporting'
import { startSessionReplay } from '@shared/observability/session-replay'
import { liveMatchMarkers, pageArrival } from '@engine/runtime/browser-match-marker'
import { guardTranslatedDom } from '@shared/react/translated-dom-guard'
import { trackVisitStart } from '@shared/observability/analytics'
import { positionDocument } from '@shared/observability/private-path'
import { settleHome } from '@shared/home'
import { startAndroidInstall } from '@shared/pwa/install'
import { featureGates } from '@shared/release/feature-gates'
import { liveRelease } from '@shared/release/live-release'
import type { mountApp as MountApp } from './mount'

startAndroidInstall()
initReporting()
startSessionReplay()
guardTranslatedDom()
// Before the visit is counted and the app mounts: a player's visit starts on Play, not the landing.
settleHome()
// The deferred tracker has run by now; the send does not wait on the page.
trackVisitStart()
// Before the app loads, so that a feature that breaks it can still be turned off for the next load.
featureGates.start()
reportLostMatchesAfterLoad()

/** Reports matches a reload, discard or closed tab ended, once the tracker has loaded. */
function reportLostMatchesAfterLoad(): void {
  if (positionDocument) {
    return
  }
  const arrival = pageArrival()
  const report = () =>
    void liveMatchMarkers.reportLost(
      arrival,
      () =>
        import('@engine/worker/browser-release')
          .then(({ getBrowserRelease }) => getBrowserRelease())
          .then((release) => release.releaseId),
      async (writer) => {
        await liveRelease.check()
        return liveRelease.mayReadSaveFrom(writer)
      },
      () => import('@features/table/owned-save').then(({ noLocalTableHost }) => noLocalTableHost()),
    )
  if (document.readyState === 'complete') {
    report()
  } else {
    window.addEventListener('load', report, { once: true })
  }
}

async function bootstrap(): Promise<void> {
  const target = document.getElementById('app')
  if (!target) {
    throw new Error('Missing #app mount target')
  }

  let mountApp: typeof MountApp
  try {
    mountApp = (await import('./mount')).mountApp
  } catch (error) {
    reportBootstrapFailure(error)
    target.innerHTML = `<main class="public-theme bootstrap-recovery" aria-labelledby="bootstrap-title">
      <div role="alert">
        <h1 id="bootstrap-title">Forge Web could not load</h1>
        <p>Check your connection, then refresh to try again.</p>
      </div>
      <button type="button" class="public-primary">Refresh page</button>
    </main>`
    target.querySelector('button')?.addEventListener('click', () => location.reload())
    return
  }
  mountApp(target)
  if (import.meta.env.DEV) {
    const { installGreDebugBridge } = await import('@engine/debug/gre-debug-bridge')
    installGreDebugBridge()
  }
}

void bootstrap()
