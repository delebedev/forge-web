/**
 * Tells a tab whether the site moved to a newer release since the tab loaded. A release
 * replaces the site's files and can change the API and engine files an old tab still
 * asks for, so a tab on an older release reloads itself where the player loses nothing: at a
 * move to another page (app/page-update.ts), before a game start, before reading a match-page
 * save, and when a page's files are gone (load-page.ts). The player is asked to
 * reload only when something already failed on the old page.
 *
 * The build writes its revision into the bundle (`__GIT_SHA__`) and into `/version.json`
 * (vite.config.ts); the edge serves that file uncached, so it names the live release.
 */

/** The path the build writes its revision to. */
export const VERSION_PATH = '/version.json'

/** Checks closer together than this reuse the last answer. */
const CHECK_INTERVAL_MS = 60_000

/** A reload that has not replaced the page by now was stopped. */
export const RELOAD_MS = 10_000

/** The revision this tab last reloaded itself from, whatever for (sessionStorage). */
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
  private stuck = false
  private keeps: () => boolean = () => false
  /** The live revision the last answered check named. */
  private live: string | null = null
  /** Checks that named a live revision. */
  private answers = 0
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

  /** Something this page needs failed on it and a newer release is out: only a reload helps. */
  snapshot(): boolean {
    return this.stuck
  }

  /** The last answered check named a newer release. */
  get older(): boolean {
    return this.stale
  }

  /** A stale page, or a different writer while offline, cannot conclude the save is gone. */
  mayReadSaveFrom(writer?: string): boolean {
    return (
      !this.stale && (this.live !== null || !isOlderRelease(this.deps.revision, writer ?? null))
    )
  }

  /** The tab never reloads itself while [keeps] says it holds something a reload would lose. */
  keepWhile(keeps: () => boolean): void {
    this.keeps = keeps
  }

  /**
   * The page could not read or load something it needs. On an older release it now asks for a
   * reload, but not while the site does not answer: then the connection failed, not the page.
   */
  async pageFailed(): Promise<void> {
    const { answers } = this
    if ((await this.check(true)) && this.answers > answers && !this.stuck) {
      this.stuck = true
      for (const listener of this.listeners) {
        listener()
      }
    }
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
        const live = liveRevision(body)
        if (live) {
          this.live = live
          this.answers++
        }
        return isOlderRelease(this.deps.revision, this.live)
      })
      .catch(() => this.stale)
      .then((stale) => {
        this.pending = null
        this.stale ||= stale
        return stale
      })
    return this.pending
  }

  /**
   * Resolves true when a game start should reload the tab onto the live release first: the tab
   * is on an older release, holds nothing unsaved and has not already reloaded from this
   * revision. A tab that reloaded and came back on the same revision (a cached page, a release
   * still going out) starts where it is, so a live revision that keeps disagreeing costs one
   * reload, never a loop.
   */
  async reloadBeforeStart(): Promise<boolean> {
    const older = await this.check(true)
    return this.reloading || (older && !this.keeps() && this.reloadedFrom() === false)
  }

  /**
   * Reloads a tab already known to be old at a move to another page, whose address is set by now.
   * True when the tab is on its way. It asks nothing here: a move does not wait for an answer.
   */
  reloadOnMove(): boolean {
    return (this.stale || this.reloading) && this.reload()
  }

  /** This page is reloading: a second caller waits for that reload instead of carrying on here. */
  get reloading(): boolean {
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
   * Reloads the tab onto the live release, remembering the revision it leaves; false, without
   * reloading, when the page holds something unsaved, or when it cannot remember the revision or
   * already reloaded from it (a reload without the guard could loop). A reload the player asked
   * for (`asked`) needs no guard.
   */
  reload(asked = false): boolean {
    if (this.reloading && !asked) {
      // The address may have changed since: a browser loads the one at the last call.
      this.deps.reload()
      return true
    }
    if (!asked && (this.keeps() || this.reloadedFrom() !== false)) {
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
