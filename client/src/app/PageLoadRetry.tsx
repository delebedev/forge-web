import { liveRelease } from '@shared/release/live-release'
import { Button } from '@shared/ui/Button'

/** Stands where a page would, when its files did not arrive. The address stays, so a reload asks for them again. */
export function PageLoadRetry() {
  return (
    <section className="public-theme bootstrap-recovery" aria-labelledby="page-load-title">
      <div role="alert">
        <h1 id="page-load-title">This page did not load</h1>
        <p>
          {liveRelease.older
            ? 'Forge Web was updated. Reload the page to go on.'
            : 'Check your connection, then try again.'}
        </p>
      </div>
      <Button onClick={() => location.reload()}>
        {liveRelease.older ? 'Reload' : 'Try again'}
      </Button>
    </section>
  )
}
