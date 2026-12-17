/**
 * Tells a tab whether the site moved to a newer release since the tab loaded. A release
 * replaces the site's files and can change the API and engine files an old tab still
 * asks for, so a tab on an older release asks the player to reload instead of failing.
 *
 * The build writes its revision into the bundle (`__GIT_SHA__`) and into `/version.json`
 * (vite.config.ts); the edge serves that file uncached, so it names the live release.
 */

/** The path the build writes its revision to. */
export const VERSION_PATH = '/version.json'

/** Checks closer together than this reuse the last answer. */
const CHECK_INTERVAL_MS = 60_000

export const STALE_RELEASE_MESSAGE =
  'Forge Web was updated while this tab was open. Reload the page to start your game.'

/** Thrown before a game starts in a tab on an older release. */
export class StaleReleaseError extends Error {
  constructor() {
    super(STALE_RELEASE_MESSAGE)
    this.name = 'StaleReleaseError'
  }
}

/** The live revision differs from this tab's; an unknown revision on either side never does. */
export function isOlderRelease(tab: string, live: string | null): boolean {
  return Boolean(tab) && tab !== 'dev' && Boolean(live) && live !== tab
}

export type LiveReleaseDeps = {
  revision: string
  fetchVersion: () => Promise<unknown>
  now: () => number
}

function liveRevision(body: unknown): string | null {
  const revision = (body as { revision?: unknown } | null)?.revision
  return typeof revision === 'string' && revision ? revision : null
}

export class LiveRelease {
  private stale = false
  private checkedAt = Number.NEGATIVE_INFINITY
  private pending: Promise<boolean> | null = null
  private readonly listeners = new Set<() => void>()
  private readonly deps: LiveReleaseDeps

  constructor(deps: LiveReleaseDeps) {
    this.deps = deps
  }

  snapshot(): boolean {
    return this.stale
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /**
   * Resolves true when this tab is on an older release. A failed check counts as current:
   * the next request reports its own failure, and the next check asks again.
   */
  check(force = false): Promise<boolean> {
    if (this.stale) {
      return Promise.resolve(true)
    }
    if (this.pending) {
      return this.pending
    }
    if (!force && this.deps.now() - this.checkedAt < CHECK_INTERVAL_MS) {
      return Promise.resolve(false)
    }
    this.checkedAt = this.deps.now()
    this.pending = this.deps
      .fetchVersion()
      .then((body) => isOlderRelease(this.deps.revision, liveRevision(body)))
      .catch(() => false)
      .then((stale) => {
        this.pending = null
        if (stale) {
          this.stale = true
          for (const listener of this.listeners) {
            listener()
          }
        }
        return stale
      })
    return this.pending
  }

  /** Throws `StaleReleaseError` when the tab is on an older release. */
  async assertCurrent(): Promise<void> {
    if (await this.check(true)) {
      throw new StaleReleaseError()
    }
  }
}

export const liveRelease = new LiveRelease({
  revision: typeof __GIT_SHA__ === 'string' ? __GIT_SHA__ : 'dev',
  fetchVersion: async () => {
    // A slow check must not hold a game start; a timeout counts as current.
    const response = await fetch(VERSION_PATH, {
      cache: 'no-store',
      signal: AbortSignal.timeout(3000),
    })
    return response.ok ? response.json() : null
  },
  now: () => Date.now(),
})
