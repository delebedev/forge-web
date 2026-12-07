import './app.css'
import '@shared/cards/mana.css'
import '@shell/public-theme.css'
import { initReporting, reportBootstrapFailure } from '@shared/observability/reporting'
import { initSessionReplay } from '@shared/observability/session-replay'
import { engineRuntimeOverride } from '@engine/worker/browser-runtime'
import { guardTranslatedDom } from '@shared/react/translated-dom-guard'
import type { mountApp as MountApp } from './mount'

initReporting()
initSessionReplay()
guardTranslatedDom()
// Keeps an internal `?engine-runtime=` override for the tab before navigation drops the query.
engineRuntimeOverride()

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
