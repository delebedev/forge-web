import { hasPastedName } from '@shared/cards/pasted-deck-id'
import {
  statsId,
  trackBrowserLifecycle,
  type BrowserAnalyticsContext,
} from '@shared/observability/analytics'
import type { GateAnswer } from '@contract/feature-gates'
import { localStore } from '@shared/browser-storage'
import { loadGreMatchConfig } from './gre-match'

/**
 * Browser Local matches in progress, in localStorage so a match outlives its tab's
 * sessionStorage. A page load that finds a marker its page no longer holds reports the match
 * `lost`. Liveness uses `pagehide` and a BroadcastChannel ping, not a held Web Lock: a held lock
 * keeps Chrome from freezing a hidden tab, which would change what the hidden-time fields measure.
 */
const STORAGE_KEY = 'forge:gre:liveMatches'
const CHANNEL = 'forge:gre:liveMatches'
/** How long a page load waits for an open tab to claim a marker before reporting it lost. */
const PING_MS = 1_500

export type LiveMatchMarker = {
  attemptId: string
  matchId: string
  statsId?: string
  gameType: string
  format?: string
  engineBuild?: string
  frontendBuild?: string
  deckId?: string
  /** The match's feature gates: the page that finds the marker may answer otherwise. */
  gates?: Record<string, GateAnswer>
  /** Epoch milliseconds when the match started. */
  startedAt: number
  /** The page that ran the match hid for good (closed, reloaded or navigated away). */
  gone?: boolean
}

/** Why a live match's page went away: what the page load that found its marker knows. */
export type LostCause = 'reload' | 'discarded' | 'restored' | 'closed'

type MarkerStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
type MarkerMessage = { type: 'ping' | 'alive'; attemptIds: string[] }

/** The page facts the marker reads and writes; the browser window by default. */
export type MarkerPage = {
  storage: MarkerStorage | null
  /** Messages to and from the origin's other open pages. */
  channel: {
    post(message: MarkerMessage): void
    listen(listener: (message: MarkerMessage) => void): void
  } | null
  /** `pagehide` (`persisted` when the page may come back from the back/forward cache) and `pageshow`. */
  onPageHide(listener: (persisted: boolean) => void): void
  onPageShow(listener: (persisted: boolean) => void): void
  now(): number
  wait(ms: number): Promise<void>
}

/** How this page load began, read once at startup. */
export type PageArrival = {
  /** The attempt the tab's saved match config names, if any. */
  sessionAttemptId?: string
  navigation?: string
  wasDiscarded?: boolean
}

function windowPage(): MarkerPage {
  const broadcast = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(CHANNEL)
  return {
    storage: localStore,
    channel: broadcast && {
      post: (message) => broadcast.postMessage(message),
      listen: (listener) =>
        broadcast.addEventListener('message', (event: MessageEvent<MarkerMessage>) =>
          listener(event.data),
        ),
    },
    onPageHide: (listener) =>
      globalThis.addEventListener?.('pagehide', (event) =>
        listener((event as PageTransitionEvent).persisted),
      ),
    onPageShow: (listener) =>
      globalThis.addEventListener?.('pageshow', (event) =>
        listener((event as PageTransitionEvent).persisted),
      ),
    now: () => Date.now(),
    wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  }
}

function validMarker(value: unknown): value is LiveMatchMarker {
  if (!value || typeof value !== 'object') {
    return false
  }
  const marker = value as Partial<LiveMatchMarker>
  return (
    typeof marker.attemptId === 'string' &&
    typeof marker.matchId === 'string' &&
    typeof marker.gameType === 'string' &&
    Number.isFinite(marker.startedAt)
  )
}

export class LiveMatchMarkers {
  /** Attempts whose match runs on this page. */
  private readonly live = new Set<string>()
  /** Attempts this page load reported lost without a `pagehide`. */
  private readonly died = new Set<string>()
  private readonly page: MarkerPage

  constructor(page: MarkerPage = windowPage()) {
    this.page = page
    page.channel?.listen((message) => {
      const alive =
        message.type === 'ping' ? message.attemptIds.filter((id) => this.live.has(id)) : []
      if (alive.length > 0) {
        page.channel?.post({ type: 'alive', attemptIds: alive })
      }
    })
    // A page that may return from the back/forward cache is gone until it shows again.
    page.onPageHide(() => this.markGone(true))
    page.onPageShow((persisted) => persisted && this.markGone(false))
  }

  read(): LiveMatchMarker[] {
    try {
      const parsed: unknown = JSON.parse(this.page.storage?.getItem(STORAGE_KEY) ?? '[]')
      const markers = Array.isArray(parsed) ? parsed.filter(validMarker) : []
      for (const marker of markers) {
        if (marker.deckId && hasPastedName(marker.deckId)) {
          delete marker.deckId
        }
      }
      return markers
    } catch {
      return []
    }
  }

  // Blocked or full storage keeps the marker for this page only; the next page load finds none.
  private write(markers: LiveMatchMarker[]): void {
    if (markers.length > 0) {
      this.page.storage?.setItem(STORAGE_KEY, JSON.stringify(markers))
    } else {
      this.page.storage?.removeItem(STORAGE_KEY)
    }
  }

  private markGone(gone: boolean): void {
    if (this.live.size === 0) {
      return
    }
    this.write(
      this.read().map((marker) => {
        if (!this.live.has(marker.attemptId)) {
          return marker
        }
        const { gone: _gone, ...rest } = marker
        return gone ? { ...rest, gone } : rest
      }),
    )
  }

  /** A browser match started on this page; its marker stays until the match ends here. */
  set(marker: Omit<LiveMatchMarker, 'startedAt' | 'gone'>): void {
    // This page runs one match at a time; a newer one ends any earlier marker it still holds.
    for (const held of [...this.live]) {
      if (held !== marker.attemptId) {
        this.clear(held)
      }
    }
    const markers = this.read().filter((entry) => entry.attemptId !== marker.attemptId)
    this.write([...markers, { ...marker, startedAt: this.page.now() }])
    this.live.add(marker.attemptId)
  }

  /**
   * The match ended on this page: completed, left, cancelled or failed. Only a marker this page set
   * clears: a restored page's config names the match an earlier page ran, which is reported lost.
   */
  clear(attemptId: string | undefined): void {
    if (attemptId && this.live.delete(attemptId)) {
      this.remove(attemptId)
    }
  }

  /** The page that ran the match went away without a `pagehide`: the browser killed it. */
  pageDied(attemptId: string): boolean {
    return (
      this.died.has(attemptId) ||
      (!this.live.has(attemptId) &&
        this.read().some((marker) => marker.attemptId === attemptId && !marker.gone))
    )
  }

  private remove(attemptId: string): void {
    const markers = this.read()
    const rest = markers.filter((entry) => entry.attemptId !== attemptId)
    if (rest.length !== markers.length) {
      this.write(rest)
    }
  }

  /** Whether another open page still runs the match: it answers the ping within its window. */
  async runningElsewhere(attemptId: string): Promise<boolean> {
    const channel = this.page.channel
    if (!channel || this.live.has(attemptId)) {
      return false
    }
    let alive = false
    channel.listen((message) => {
      alive ||= message.type === 'alive' && message.attemptIds.includes(attemptId)
    })
    channel.post({ type: 'ping', attemptIds: [attemptId] })
    await this.page.wait(PING_MS)
    return alive
  }

  /**
   * Reports each marker whose page is gone as `browser-lifecycle` stage `lost`, then removes it.
   * A marker its page did not mark gone (a discard, a crash, a killed mobile tab, or a match still
   * running in another tab) is reported only when no open page claims it within the ping window.
   */
  async reportLost(
    arrival: PageArrival,
    currentEngineBuild: () => Promise<string | undefined>,
    canJudgeSave?: (writer?: string) => Promise<boolean>,
  ): Promise<void> {
    let found = this.read().filter((marker) => !this.live.has(marker.attemptId))
    if (canJudgeSave && found.length) {
      const reportable = await Promise.all(
        found.map((marker) => canJudgeSave(marker.frontendBuild)),
      )
      const writers = new Map(
        found.flatMap((marker, index) =>
          reportable[index] ? [[marker.attemptId, marker.frontendBuild] as const] : [],
        ),
      )
      found = this.read().filter(
        (marker) =>
          writers.has(marker.attemptId) && writers.get(marker.attemptId) === marker.frontendBuild,
      )
    }
    const unclaimed = found.filter((marker) => !marker.gone).map((marker) => marker.attemptId)
    const claimed = new Set<string>()
    if (unclaimed.length > 0 && this.page.channel) {
      this.page.channel.listen((message) => {
        if (message.type === 'alive') {
          message.attemptIds.forEach((id) => claimed.add(id))
        }
      })
      this.page.channel.post({ type: 'ping', attemptIds: unclaimed })
      await this.page.wait(PING_MS)
    }
    const stored = new Map(this.read().map((marker) => [marker.attemptId, marker]))
    const lost = found.filter((marker) => {
      const current = stored.get(marker.attemptId)
      return (
        current?.startedAt === marker.startedAt &&
        current.gone === marker.gone &&
        !claimed.has(marker.attemptId) &&
        !this.live.has(marker.attemptId)
      )
    })
    if (lost.length === 0) {
      return
    }
    for (const { attemptId, gone } of lost) {
      if (!gone) {
        this.died.add(attemptId)
      }
      this.remove(attemptId)
    }
    const engineBuild = await currentEngineBuild().catch(() => undefined)
    for (const marker of lost) {
      const context: BrowserAnalyticsContext = {
        execution: 'browser',
        attemptId: marker.attemptId,
        matchId: marker.matchId,
        statsId: marker.statsId ?? statsId(marker),
        gameType: marker.gameType,
        ...(marker.format ? { format: marker.format } : {}),
        ...(marker.deckId ? { deckId: marker.deckId } : {}),
        ...(marker.frontendBuild ? { frontendBuild: marker.frontendBuild } : {}),
        ...(marker.engineBuild ? { engineBuild: marker.engineBuild } : {}),
      }
      const cause = lostCause(marker, arrival)
      // Another tab's page may only be frozen, and says nothing either.
      if (!marker.gone && cause !== 'closed') {
        // Every page load runs this module, and few have something to tell.
        void import('./game-health').then(({ gameHealth }) =>
          gameHealth.vanished(marker.format ?? marker.gameType, marker.gates),
        )
      }
      trackBrowserLifecycle('lost', context, {
        cause,
        ageMs: Math.max(0, Math.round(this.page.now() - marker.startedAt)),
        ...(engineBuild && marker.engineBuild
          ? { sameBuild: engineBuild === marker.engineBuild }
          : {}),
      })
    }
  }
}

export function lostCause(marker: LiveMatchMarker, arrival: PageArrival): LostCause {
  if (arrival.sessionAttemptId !== marker.attemptId) {
    // The tab that ran the match kept its config in sessionStorage; this one did not.
    return 'closed'
  }
  if (arrival.wasDiscarded) {
    return 'discarded'
  }
  return arrival.navigation === 'reload' ? 'reload' : 'restored'
}

/** How the current page load began, from its saved config and the Navigation Timing entry. */
export function pageArrival(): PageArrival {
  const navigation = globalThis.performance?.getEntriesByType?.('navigation')[0] as
    PerformanceNavigationTiming | undefined
  const discarded = (globalThis.document as { wasDiscarded?: boolean } | undefined)?.wasDiscarded
  const sessionAttemptId = loadGreMatchConfig()?.attemptId
  return {
    ...(sessionAttemptId ? { sessionAttemptId } : {}),
    ...(navigation?.type ? { navigation: navigation.type } : {}),
    ...(discarded ? { wasDiscarded: true } : {}),
  }
}

export const liveMatchMarkers = new LiveMatchMarkers()
