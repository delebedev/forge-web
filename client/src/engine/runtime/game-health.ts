import {
  MAX_HEALTH_MS,
  MAX_HEALTH_TURN,
  REFUSALS,
  type GameHealthMessage,
  type RuntimeHealthDetail,
} from '@contract/game-health'
import {
  ANALYTICS_RELEASE,
  analyticsTraffic,
  productionAudience,
  type TrafficPage,
} from '@shared/observability/analytics'
import { sessionStore } from '@shared/browser-storage'
import { deviceId, deviceIdOrigin } from '@shared/device-id'
import { browserEnvironment } from '@shared/observability/browser-environment'
import { engineDeviceClass } from '../worker/browser-runtime'

type Failed = Extract<GameHealthMessage, { event: 'game.failed' }>
type Refusal = (typeof REFUSALS)[number]
export type GameResult = NonNullable<Extract<GameHealthMessage, { event: 'game.ended' }>['result']>
export type FaultReason = Exclude<Failed['reason'], Refusal>
/** Players in the game, the computer's included, and how many of them are people. */
export type GameSize = { seats: number; people: number }
/**
 * `statsId` stays on the page: it is the same game's through a retry, a resume, a rejoin and
 * Recover game. A guest learns the stored game's id only once the host deals them in.
 */
export type HealthGame = {
  statsId?: string | undefined
  matchId?: string | undefined
  gameType: string
  size: GameSize | undefined
}

/** The release on which this tab last lost a game; a reload keeps it. */
const LOST_ON = 'forgeweb:health:lost-on'
/** Nothing broke, or, at a table, what broke is told by the page that runs the game. */
const NOT_THIS_PAGE = new Set<Failed['reason']>([...REFUSALS, 'host'])

function firstInTab(reason: Failed['reason'], saved: boolean): boolean {
  if (saved || NOT_THIS_PAGE.has(reason) || sessionStore.getItem(LOST_ON) === ANALYTICS_RELEASE) {
    return false
  }
  // Offline the message is lost, and the tab's next one has to count instead.
  if (globalThis.navigator?.onLine !== false) {
    sessionStore.setItem(LOST_ON, ANALYTICS_RELEASE)
  }
  return true
}

const bounded = (value: number, max: number) => Math.min(max, Math.max(0, Math.round(value)))

/** The page facts a message needs before it may leave; the browser window by default. */
type HealthPage = TrafficPage & {
  location: Pick<Location, 'href' | 'hostname'>
  navigator: Pick<Navigator, 'sendBeacon'>
}

/** In the background, also from a closing page; a message that does not arrive is dropped. */
export function sendGameHealth(
  message: object,
  page: HealthPage = window,
  production: boolean = import.meta.env.PROD,
): void {
  try {
    const { hostname } = page.location
    const smoke = analyticsTraffic(page) === 'smoke'
    if (productionAudience({ production, hostname, smoke })) {
      page.navigator.sendBeacon('/api/game-health', JSON.stringify(message))
    }
  } catch {
    // Health messages must never interrupt a game.
  }
}

function browserFields() {
  const { browser_family, browser_version, os_family } = browserEnvironment()
  return {
    page_release: ANALYTICS_RELEASE,
    browser: browser_family,
    browser_version,
    os: os_family,
    device: engineDeviceClass(),
  }
}

type DeckImport = Extract<GameHealthMessage, { event: 'deck.import' }>
type Unsupported = Extract<GameHealthMessage, { event: 'browser.unsupported' }>
const importsTold = new Set<DeckImport['result']>()

/** Each result once per page load, so that one person retrying counts once. */
export function deckImportHealth(
  result: DeckImport['result'],
  reason?: DeckImport['reason'],
  send: (message: object) => void = sendGameHealth,
): void {
  if (!importsTold.has(result)) {
    importsTold.add(result)
    send({ event: 'deck.import', ...browserFields(), result, ...(reason && { reason }) })
  }
}

export function resetDeckImportHealthForTest(): void {
  importsTold.clear()
}

export function unsupportedBrowserHealth(
  capability: Unsupported['capability'],
  send: (message: object) => void = sendGameHealth,
): void {
  send({ event: 'browser.unsupported', ...browserFields(), capability })
}

/**
 * Tells our server how games run, one message per outcome, so that they add up: starts are
 * `game.ready` plus unsaved `start` failures, and every unsaved `play` failure is a game that was
 * ready once. A game is lost at most once, also when Recover game brings it back. At a table every
 * person's page counts its own game (`features/table/table-health.ts`).
 */
export class GameHealth {
  /** The start whose board is not ready yet. A resume launches nothing, so it is no start. */
  private launch: { game: string | undefined; at: number } | null = null
  /** The failure an automatic retry is working on. */
  private retry: { game: HealthGame; reason: FaultReason } | null = null
  /** The table's latest game: a guest's board cannot tell who plays, so its size comes from here. */
  table: HealthGame | null = null
  private readonly finished = new Set<string | undefined>()
  private readonly over = new Set<string | undefined>()
  private readonly shown = new Set<string | undefined>()
  private readonly savedFailures = new Set<string>()

  send(message: object): void {
    // Outside a page there is nobody to tell, and `window` would throw.
    if (typeof window !== 'undefined') {
      sendGameHealth(message)
    }
  }

  /** A start began loading; its automatic retry keeps the first one's time. */
  launching(game: HealthGame): void {
    if (this.launch?.game !== game.statsId) {
      this.launch = { game: game.statsId, at: performance.now() }
    }
  }

  retrying(game: HealthGame, reason: FaultReason): void {
    this.retry = { game, reason }
    globalThis.addEventListener?.('pagehide', this.closing)
  }

  /** A failure being retried as the page closes is final. */
  private readonly closing = () => {
    if (this.retry) {
      this.left(this.retry.game)
    }
  }

  /** The board can be played: for the first time, or again after a retry, resume or recovery. */
  ready(game: HealthGame): void {
    this.settleRetry(game, true)
    this.shown.add(game.statsId)
    if (this.launch && this.launch.game === game.statsId) {
      const loadMs = bounded(performance.now() - this.launch.at, MAX_HEALTH_MS)
      this.launch = null
      this.report(game, { event: 'game.ready', load_ms: loadMs })
    }
  }

  failed(game: HealthGame, reason: FaultReason, runtime?: RuntimeHealthDetail): void {
    this.fail(game, reason, false, runtime)
  }

  /** The player gave up on the game; a failure being retried is final then. */
  left(game: Pick<HealthGame, 'statsId'>): void {
    this.settleRetry(game, false)
  }

  /** The start ended before the engine ran a game. */
  refused(game: HealthGame, reason: Refusal): void {
    this.launching(game)
    this.fail(game, reason, false)
  }

  ended(game: HealthGame, result: GameResult, turn: number, maxWaitMs: number): void {
    // The retry can replay the answer that ends the game, with no decision after it.
    this.settleRetry(game, true)
    if (this.over.has(game.statsId)) {
      return
    }
    this.over.add(game.statsId)
    this.finished.add(game.statsId)
    // Over before this player could do anything, so it never was a start either.
    if (this.launch?.game === game.statsId) {
      this.launch = null
      return
    }
    this.report(game, {
      event: 'game.ended',
      result,
      turn: bounded(turn, MAX_HEALTH_TURN),
      max_wait_ms: bounded(maxWaitMs, MAX_HEALTH_MS),
    })
  }

  /**
   * The board came back with this player out. A page that never showed them playing is a reopened
   * one, and the page before it told the end.
   */
  foundOut(game: HealthGame, result: GameResult, turn: number, maxWaitMs: number): void {
    if (this.shown.has(game.statsId)) {
      this.ended(game, result, turn, maxWaitMs)
    } else {
      this.over.add(game.statsId)
      this.finished.add(game.statsId)
    }
  }

  private settleRetry(game: Pick<HealthGame, 'statsId'>, saved: boolean): void {
    if (this.retry && this.retry.game.statsId === game.statsId) {
      const { reason, game: lost } = this.retry
      this.retry = null
      this.fail(lost, reason, saved)
    }
  }

  private fail(
    game: HealthGame,
    reason: Failed['reason'],
    saved: boolean,
    runtime?: RuntimeHealthDetail,
  ): void {
    const phase = this.launch?.game === game.statsId ? 'start' : 'play'
    const once = `${phase} ${game.statsId}`
    if (this.finished.has(game.statsId) || (saved && this.savedFailures.has(once))) {
      return
    }
    if (saved) {
      this.savedFailures.add(once)
    } else {
      this.finished.add(game.statsId)
      // The player may already have started another game.
      if (phase === 'start') {
        this.launch = null
      }
      if (this.retry?.game.statsId === game.statsId) {
        this.retry = null
      }
    }
    this.report(game, {
      event: 'game.failed',
      phase,
      reason,
      saved,
      first_in_tab: firstInTab(reason, saved),
      ...(game.matchId ? { match_id: game.matchId } : {}),
      ...(reason === 'runtime' ? runtime : undefined),
      // An id that ends with the page can be sent no letter, and a refused start calls for none.
      ...(!REFUSALS.some((refusal) => refusal === reason) &&
        deviceIdOrigin().storage === 'persistent' && { device_id: deviceId() }),
    })
  }

  private report(game: HealthGame, outcome: object): void {
    const { size } = this.table && this.table.statsId === game.statsId ? this.table : game
    this.send({
      ...outcome,
      ...browserFields(),
      game_type: game.gameType,
      ...size,
    })
  }
}

export const gameHealth = new GameHealth()
