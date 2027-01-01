import { hasPastedName } from '@shared/cards/pasted-deck-id'
import {
  MATCH_ENGINE_WORK,
  statsId,
  trackBrowserLifecycle,
  type BrowserAnalyticsContext,
  type MatchNoteFacts,
  type MatchPageFacts,
  type TableRole,
} from '@shared/observability/analytics'
import type { GateAnswer } from '@contract/feature-gates'
import { localStore } from '@shared/browser-storage'
import { loadGreMatchConfig } from './gre-match'
import { attemptVisibility, type AttemptVisibility } from './page-visibility'

/**
 * Browser Local matches in progress, in localStorage so a match outlives its tab's
 * sessionStorage. A page load that finds a marker its page no longer holds reports the match
 * `lost`. Liveness uses `pagehide` and a BroadcastChannel ping, not a held Web Lock: a held lock
 * keeps Chrome from freezing a hidden tab, which would change what the hidden-time fields measure.
 */
const STORAGE_KEY = 'forge:gre:liveMatches'
const MARKER_PREFIX = `${STORAGE_KEY}:`
const CHANNEL = 'forge:gre:liveMatches'
/** How long a page load waits for an open tab to claim a marker before reporting it lost. */
const PING_MS = 1_500
const NOTE_WINDOW_MS = 1_000
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000
const MAX_COUNT = 1_000_000
// Keep table validation (and its schema runtime) out of the startup module.
const MAX_TABLE_SIZE = 4

type MatchNote = MatchPageFacts & MatchNoteFacts & { writtenAt: number }
type NoteSource = {
  read(): MatchNoteFacts
  subscribe(listener: () => void): () => void
}

function bounded(value: number, max: number): number {
  return Number.isFinite(value) ? Math.min(max, Math.max(0, Math.round(value))) : 0
}

function noteCounts({ turn, idleMs, permanents, peakPermanents }: MatchNoteFacts): MatchNoteFacts {
  return {
    ...(turn != null && Number.isFinite(turn) && { turn: bounded(turn, MAX_COUNT) }),
    ...(idleMs != null && Number.isFinite(idleMs) && { idleMs: bounded(idleMs, 3_600_000) }),
    ...(permanents != null &&
      Number.isFinite(permanents) && {
        permanents: bounded(permanents, MAX_COUNT),
      }),
    ...(peakPermanents != null &&
      Number.isFinite(peakPermanents) && {
        peakPermanents: bounded(peakPermanents, MAX_COUNT),
      }),
  }
}

/** Select only bounded facts from storage; a missing or invalid note doesn't invalidate its marker. */
function lostNote(note: MatchNote | undefined, arrivalAt: number) {
  if (
    !note ||
    !Number.isSafeInteger(note.writtenAt) ||
    typeof note.hidden !== 'boolean' ||
    typeof note.zoomed !== 'boolean'
  ) {
    return {}
  }
  const { waitingOn, workingOn } = note
  return {
    hidden: note.hidden,
    zoomed: note.zoomed,
    hiddenMs: bounded(note.hiddenMs, MAX_AGE_MS),
    visibilityAgeMs: bounded(note.visibilityAgeMs, MAX_AGE_MS),
    pageAgeMs: bounded(note.pageAgeMs, MAX_AGE_MS),
    noteAgeMs: bounded(arrivalAt - note.writtenAt, MAX_AGE_MS),
    ...noteCounts(note),
    ...((waitingOn === 'player' || waitingOn === 'opponent' || waitingOn === 'engine') && {
      waitingOn,
    }),
    ...(workingOn && MATCH_ENGINE_WORK.includes(workingOn) && { workingOn }),
  }
}

export type LiveMatchMarker = {
  attemptId: string
  matchId: string
  statsId?: string
  gameType: string
  format?: string
  engineBuild?: string
  frontendBuild?: string
  deckId?: string
  tableRole?: TableRole
  tableSize?: number
  /** This host already holds the browser's owned-table lock. Not a lock name or seat identifier. */
  ownedHost?: true
  /** A table link was accepted again on this page; a prior page cannot still own that link. */
  reclaimedAt?: number
  /** The match's feature gates: the page that finds the marker may answer otherwise. */
  gates?: Record<string, GateAnswer>
  /** Epoch milliseconds when the match started. */
  startedAt: number
  /** The page that ran the match hid for good (closed, reloaded or navigated away). */
  gone?: boolean
  note?: MatchNote
}

/** Why a live match's page went away: what the page load that found its marker knows. */
export type LostCause = 'reload' | 'discarded' | 'restored' | 'closed'

type MarkerStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> & {
  keys(prefix: string): string[]
}
type MarkerMessage = { type: 'ping' | 'alive'; attemptIds: string[]; soloOnly?: true }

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
  pageAge(): number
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
    pageAge: () => performance.now(),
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
    (marker.tableRole === undefined ||
      marker.tableRole === 'host' ||
      marker.tableRole === 'guest') &&
    Number.isFinite(marker.startedAt)
  )
}

export class LiveMatchMarkers {
  /** The attempt this document still owns, including while in the back/forward cache. */
  private live?: LiveMatchMarker
  /** Attempts this page load reported lost without a `pagehide`. */
  private readonly died = new Set<string>()
  private readonly page: MarkerPage
  private readonly visibility: AttemptVisibility
  private noteSource?: NoteSource
  private stopNote?: () => void
  private noteTimer?: ReturnType<typeof setTimeout>
  private zoomed = false

  constructor(page: MarkerPage = windowPage(), visibility: AttemptVisibility = attemptVisibility) {
    this.page = page
    this.visibility = visibility
    page.channel?.listen((message) => {
      const id = this.live?.attemptId
      if (
        id &&
        message.type === 'ping' &&
        (!message.soloOnly || !this.live?.tableRole) &&
        message.attemptIds.includes(id)
      ) {
        page.channel?.post({ type: 'alive', attemptIds: [id] })
      }
    })
    // A page that may return from the back/forward cache is gone until it shows again.
    page.onPageHide(() => this.markGone(true))
    page.onPageShow((persisted) => persisted && this.markGone(false))
  }

  /** Older pages wrote all markers under one key. Read those until they are reported or cleared. */
  private readLegacy(): LiveMatchMarker[] {
    try {
      const parsed: unknown = JSON.parse(this.page.storage?.getItem(STORAGE_KEY) ?? '[]')
      return Array.isArray(parsed) ? parsed.filter(validMarker) : []
    } catch {
      return []
    }
  }

  read(): LiveMatchMarker[] {
    const markers = new Map(this.readLegacy().map((marker) => [marker.attemptId, marker]))
    const storage = this.page.storage
    for (const key of storage?.keys(MARKER_PREFIX) ?? []) {
      try {
        const marker: unknown = JSON.parse(storage?.getItem(key) ?? 'null')
        if (validMarker(marker) && key === MARKER_PREFIX + marker.attemptId) {
          markers.set(marker.attemptId, marker)
        }
      } catch {
        // One unreadable marker shouldn't hide the others.
      }
    }
    for (const marker of markers.values()) {
      if (marker.deckId && hasPastedName(marker.deckId)) {
        delete marker.deckId
      }
    }
    return [...markers.values()]
  }

  pageFacts(): MatchPageFacts {
    const { hidden, hiddenMs } = this.visibility.snapshot()
    return {
      hidden,
      hiddenMs: bounded(hiddenMs, MAX_AGE_MS),
      visibilityAgeMs: bounded(this.visibility.visibilityAgeMs(), MAX_AGE_MS),
      pageAgeMs: bounded(this.page.pageAge(), MAX_AGE_MS),
      zoomed: this.zoomed,
    }
  }

  /** The live renderer reports only settled zoom, never pointer moves. */
  setZoom = (matchId: string, zoomed: boolean): void => {
    if (this.live?.matchId === matchId && this.zoomed !== zoomed) {
      this.zoomed = zoomed
      this.noteChanged()
    }
  }

  /** Coalesce bursts without letting a stream of moves postpone the note indefinitely. */
  noteChanged = (): void => {
    if (this.noteSource && !this.live?.gone && this.noteTimer == null) {
      this.noteTimer = setTimeout(() => this.refreshNote(), NOTE_WINDOW_MS)
    }
  }

  private refreshNote(): void {
    clearTimeout(this.noteTimer)
    this.noteTimer = undefined
    const marker = this.live
    if (!marker) {
      return
    }
    const facts = this.noteSource?.read()
    if (facts) {
      marker.note = {
        waitingOn: facts.waitingOn,
        workingOn: facts.workingOn,
        ...noteCounts(facts),
        ...this.pageFacts(),
        writtenAt: this.page.now(),
      }
    }
    // One synchronous write to this attempt only. Other tabs can clear their own markers.
    this.page.storage?.setItem(MARKER_PREFIX + marker.attemptId, JSON.stringify(marker))
  }

  private markGone(gone: boolean): void {
    if (this.live) {
      this.live.gone = gone || undefined
      this.refreshNote()
    }
  }

  /** A browser match started on this page; its marker stays until the match ends here. */
  set(marker: Omit<LiveMatchMarker, 'startedAt' | 'gone' | 'note'>, source?: NoteSource): void {
    // This page runs one match at a time; a newer one ends any earlier marker it still holds.
    if (this.live?.attemptId !== marker.attemptId) {
      this.clear(this.live?.attemptId)
    }
    this.stopNote?.()
    this.stopNote = undefined
    this.noteSource = source
    this.live = { ...marker, startedAt: this.page.now() }
    this.refreshNote()
    if (source) {
      const stopFrames = source.subscribe(this.noteChanged)
      const stopVisibility = this.visibility.onChange(() => {
        if (!this.live?.gone) {
          this.refreshNote()
        }
      })
      this.stopNote = () => {
        stopFrames()
        stopVisibility()
      }
    }
  }

  /**
   * The match ended on this page: completed, left, cancelled or failed. Only a marker this page set
   * clears: a restored page's config names the match an earlier page ran, which is reported lost.
   */
  clear(attemptId: string | undefined): void {
    if (attemptId && this.live?.attemptId === attemptId) {
      this.detach()
      this.remove(attemptId)
    }
  }

  /** A table closes its transport on pagehide, even if the browser caches the document. */
  leavePage(attemptId: string): void {
    if (this.live?.attemptId === attemptId) {
      if (!this.live.gone) {
        this.markGone(true)
      }
      this.detach()
    }
  }

  tableLinkReclaimed(attemptId: string): void {
    if (this.live?.attemptId === attemptId && this.live.tableRole) {
      this.live.reclaimedAt = this.page.now()
      this.refreshNote()
    }
  }

  private detach(): void {
    this.live = undefined
    clearTimeout(this.noteTimer)
    this.noteTimer = undefined
    this.stopNote?.()
    this.stopNote = undefined
    this.noteSource = undefined
    this.zoomed = false
  }

  /** The page that ran the match went away without a `pagehide`: the browser killed it. */
  pageDied(attemptId: string): boolean {
    return (
      this.died.has(attemptId) ||
      (this.live?.attemptId !== attemptId &&
        this.read().some(
          (marker) => !marker.tableRole && marker.attemptId === attemptId && !marker.gone,
        ))
    )
  }

  private remove(attemptId: string): void {
    this.page.storage?.removeItem(MARKER_PREFIX + attemptId)
    const markers = this.readLegacy()
    const rest = markers.filter((entry) => entry.attemptId !== attemptId)
    if (rest.length !== markers.length) {
      if (rest.length) {
        this.page.storage?.setItem(STORAGE_KEY, JSON.stringify(rest))
      } else {
        this.page.storage?.removeItem(STORAGE_KEY)
      }
    }
  }

  /** Whether another open page still runs the match: it answers the ping within its window. */
  async runningElsewhere(attemptId: string): Promise<boolean> {
    const channel = this.page.channel
    if (!channel || this.live?.attemptId === attemptId) {
      return false
    }
    let alive = false
    channel.listen((message) => {
      alive ||= message.type === 'alive' && message.attemptIds.includes(attemptId)
    })
    channel.post({ type: 'ping', attemptIds: [attemptId], soloOnly: true })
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
    noLocalTableHost?: () => Promise<boolean>,
  ): Promise<void> {
    const arrivalAt = this.page.now()
    let found = this.read().filter((marker) => this.live?.attemptId !== marker.attemptId)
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
    const unclaimed = found
      .filter((marker) => !marker.tableRole && !marker.gone)
      .map((marker) => marker.attemptId)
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
    const hostAbsent =
      found.some(({ tableRole, ownedHost }) => tableRole === 'host' && ownedHost === true) &&
      (await noLocalTableHost?.().catch(() => false))
    const stored = new Map(this.read().map((marker) => [marker.attemptId, marker]))
    for (const marker of stored.values()) {
      if (
        marker.tableRole &&
        !marker.gone &&
        marker.attemptId !== this.live?.attemptId &&
        arrivalAt - marker.startedAt > MAX_AGE_MS
      ) {
        this.remove(marker.attemptId)
        stored.delete(marker.attemptId)
      }
    }
    const lost = found.flatMap((marker) => {
      const current = stored.get(marker.attemptId)
      return current?.startedAt === marker.startedAt &&
        current.gone === marker.gone &&
        !claimed.has(marker.attemptId) &&
        (!current.tableRole ||
          (noLocalTableHost && tablePageGone(current, stored, hostAbsent === true))) &&
        this.live?.attemptId !== marker.attemptId
        ? [current]
        : []
    })
    if (lost.length === 0) {
      return
    }
    for (const { attemptId, gone, tableRole } of lost) {
      if (!gone && !tableRole) {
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
        ...(!marker.tableRole && marker.deckId ? { deckId: marker.deckId } : {}),
        ...(marker.tableRole ? { tableRole: marker.tableRole } : {}),
        ...(marker.tableRole &&
        Number.isInteger(marker.tableSize) &&
        marker.tableSize! >= 2 &&
        marker.tableSize! <= MAX_TABLE_SIZE
          ? { tableSize: marker.tableSize }
          : {}),
        ...(marker.frontendBuild ? { frontendBuild: marker.frontendBuild } : {}),
        ...(marker.engineBuild ? { engineBuild: marker.engineBuild } : {}),
      }
      const cause = marker.tableRole ? undefined : lostCause(marker, arrival)
      // Another tab's page may only be frozen, and says nothing either.
      if (!marker.gone && cause && cause !== 'closed') {
        // Every page load runs this module, and few have something to tell.
        void import('./game-health').then(({ gameHealth }) =>
          gameHealth.vanished(marker.format ?? marker.gameType, marker.gates),
        )
      }
      trackBrowserLifecycle('lost', context, {
        ...(cause && { cause }),
        pagehide: marker.gone === true,
        ...lostNote(marker.note, arrivalAt),
        ageMs: Math.max(0, Math.round(this.page.now() - marker.startedAt)),
        ...(engineBuild && marker.engineBuild
          ? { sameBuild: engineBuild === marker.engineBuild }
          : {}),
      })
    }
  }
}

function tablePageGone(
  marker: LiveMatchMarker,
  stored: Map<string, LiveMatchMarker>,
  hostAbsent: boolean,
): boolean {
  if (marker.tableRole === 'host' && marker.ownedHost === true) {
    // The native lock covers all owned hosts, including a frozen page and a restored one.
    return hostAbsent
  }
  // A silent guest may still hold the seat. An older marker does not veto a known newer close.
  return (
    marker.gone === true &&
    ![...stored.values()].some(
      (other) =>
        other.attemptId !== marker.attemptId &&
        other.matchId === marker.matchId &&
        other.tableRole === marker.tableRole &&
        !other.gone &&
        (other.reclaimedAt ?? other.startedAt) >= (marker.reclaimedAt ?? marker.startedAt),
    )
  )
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
