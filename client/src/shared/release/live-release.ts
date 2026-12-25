/**
 * Tells a tab whether the site moved to a newer release since the tab loaded. A release
 * replaces the site's files and can change the API and engine files an old tab still
 * asks for, so a tab on an older release asks the player to reload, and reloads itself
 * instead of failing: before a game start, before resuming a match the live release saved,
 * and when a page's files are gone (load-page.ts).
 *
 * The build writes its revision into the bundle (`__GIT_SHA__`) and into `/version.json`
 * (vite.config.ts); the edge serves that file uncached, so it names the live release.
 */

/** The path the build writes its revision to. */
export const VERSION_PATH = '/version.json'

/** Checks closer together than this reuse the last answer. */
const CHECK_INTERVAL_MS = 60_000

/** A reload that has not replaced the page by now was stopped. */
const RELOAD_MS = 10_000

/** The revision this tab last reloaded itself from: a start, a resume or a missing page (sessionStorage). */
const START_RELOAD_KEY = 'forge:release:startReloadFrom'

/** The live revision differs from this tab's; an unknown revision on either side never does. */
export function isOlderRelease(tab: string, live: string | null): boolean {
  return Boolean(tab) && tab !== 'dev' && Boolean(live) && live !== tab
}

export type LiveReleaseDeps = {
  revision: string
  fetchVersion: () => Promise<unknown>
  now: () => number
  /** Survives a reload of this tab; null when the browser offers none. */
  storage: () => Pick<Storage, 'getItem' | 'setItem'> | null
  reload: () => void
}

function liveRevision(body: unknown): string | null {
  const revision = (body as { revision?: unknown } | null)?.revision
  return typeof revision === 'string' && revision ? revision : null
}

export class LiveRelease {
  private stale = false
  /** The live revision the last answered check named. */
  private live: string | null = null
  private reloadedAt = Number.NEGATIVE_INFINITY
  private checkedAt = Number.NEGATIVE_INFINITY
  private pending: Promise<boolean> | null = null
  private readonly listeners = new Set<() => void>()
  private readonly deps: LiveReleaseDeps

  constructor(deps: LiveReleaseDeps) {
    this.deps = deps
    // A page that did move off the revision it reloaded from forgets it: should the tab later bring
    // that old page back (back/forward, a restored tab), its start reloads once again.
    try {
      const storage = deps.storage()
      const from = storage?.getItem(START_RELOAD_KEY)
      if (from && from !== deps.revision) {
        storage!.setItem(START_RELOAD_KEY, '')
      }
    } catch {
      // No storage: this tab never reloads for a start.
    }
  }

  snapshot(): boolean {
    return this.stale
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /**
   * Resolves true when this tab is on an older release. A failed check keeps the last answer,
   * which is current until a check found a newer release: the next request reports its own
   * failure, and the next check asks again. A forced check always asks.
   */
  check(force = false): Promise<boolean> {
    if (this.stale && !force) {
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
      .then((body) => {
        this.live = liveRevision(body) ?? this.live
        return isOlderRelease(this.deps.revision, this.live)
      })
      .catch(() => this.stale)
      .then((stale) => {
        this.pending = null
        if (stale && !this.stale) {
          this.stale = true
          for (const listener of this.listeners) {
            listener()
          }
        }
        return stale
      })
    return this.pending
  }

  /**
   * Resolves true when a game start should reload the tab onto the live release first: the tab
   * is on an older release and has not already reloaded from this revision. A tab that reloaded
   * and came back on the same revision (a cached page, a release still going out) starts where
   * it is, so a live revision that keeps disagreeing costs one reload, never a loop.
   * With `onto`, only when that revision is the live one.
   */
  async reloadBeforeStart(onto?: string): Promise<boolean> {
    const older = await this.check(true)
    return (
      this.reloading ||
      (older && (onto === undefined || this.live === onto) && this.reloadedFrom() === false)
    )
  }

  /** This page is reloading: a second caller waits for that reload instead of carrying on here. */
  private get reloading(): boolean {
    return this.deps.now() - this.reloadedAt < RELOAD_MS
  }

  /** Whether this tab already reloaded from this revision; null when it cannot remember. */
  private reloadedFrom(): boolean | null {
    try {
      const storage = this.deps.storage()
      return storage == null ? null : storage.getItem(START_RELOAD_KEY) === this.deps.revision
    } catch {
      return null
    }
  }

  /**
   * Reloads the tab for a game start, remembering the revision it leaves; false, without
   * reloading, when it cannot remember it or already reloaded from this revision (a reload without
   * the guard could loop). A reload the player asked for (`asked`) needs no guard.
   */
  reload(asked = false): boolean {
    if (this.reloading && !asked) {
      return true
    }
    if (!asked && this.reloadedFrom() !== false) {
      return false
    }
    try {
      this.deps.storage()?.setItem(START_RELOAD_KEY, this.deps.revision)
    } catch {
      // A reload the player asked for goes ahead unguarded.
      if (!asked) {
        return false
      }
    }
    this.reloadedAt = this.deps.now()
    this.deps.reload()
    return true
  }
}

export const liveRelease = new LiveRelease({
  revision: typeof __GIT_SHA__ === 'string' ? __GIT_SHA__ : 'dev',
  fetchVersion: async () => {
    // A slow check must not hold a game start; a timeout keeps the last answer.
    const response = await fetch(VERSION_PATH, {
      cache: 'no-store',
      signal: AbortSignal.timeout(3000),
    })
    return response.ok ? response.json() : null
  },
  now: () => Date.now(),
  // The reload guard must survive the reload, so it needs the browser's own storage or none.
  // eslint-disable-next-line no-restricted-globals
  storage: () => (typeof sessionStorage === 'undefined' ? null : sessionStorage),
  reload: () => location.reload(),
})
