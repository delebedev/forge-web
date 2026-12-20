import { Button } from '@shared/ui/Button'

/** Shown by the root error boundary instead of a blank page when rendering fails. */
export function AppCrashRecovery() {
  return (
    <main className="public-theme bootstrap-recovery" aria-labelledby="app-crash-title">
      <div role="alert">
        <h1 id="app-crash-title">Something went wrong</h1>
        <p>Forge Web stopped working on this page. Reload to continue.</p>
      </div>
      <Button onClick={() => location.reload()}>Reload page</Button>
    </main>
  )
}
