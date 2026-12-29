import { MAX_HEALTH_MS, MAX_HEALTH_TURN, type GameHealthMessage } from '@contract/game-health'
import {
  ANALYTICS_RELEASE,
  analyticsTraffic,
  productionAudience,
  type BrowserAnalyticsContext,
  type TrafficPage,
} from '@shared/observability/analytics'
import { browserEnvironment } from '@shared/observability/browser-environment'
import { privateDocument } from '@shared/observability/private-path'
import { engineDeviceClass } from '../worker/browser-runtime'

type Failed = Extract<GameHealthMessage, { event: 'game.failed' }>
type Refusal = 'deck-rejected' | 'stale-release' | 'unsupported'
type FaultReason = Exclude<Failed['reason'], Refusal>
/** `statsId` stays on the page: it is the same game's through a retry, a resume and Recover game. */
type HealthGame = Pick<BrowserAnalyticsContext, 'statsId' | 'matchId' | 'gameType'>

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
    if (!privateDocument && productionAudience({ production, hostname, smoke })) {
      page.navigator.sendBeacon('/api/game-health', JSON.stringify(message))
    }
  } catch {
    // Health messages must never interrupt a game.
  }
}

/**
 * Tells our server how solo games run, one message per outcome, so that they add up:
 * starts are `game.ready` plus unsaved `start` failures, and every unsaved `play` failure is a
 * game that was ready once. A game is lost at most once, also when Recover game brings it back.
 */
export class GameHealth {
  /** The start whose board is not ready yet. A resume launches nothing, so it is no start. */
  private launch: { game: string | undefined; at: number } | null = null
  /** The failure an automatic retry is working on. */
  private retry: { game: string | undefined; reason: FaultReason } | null = null
  private readonly finished = new Set<string | undefined>()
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
    this.retry = { game: game.statsId, reason }
  }

  /** The board can be played: for the first time, or again after a retry, resume or recovery. */
  ready(game: HealthGame): void {
    this.settleRetry(game, true)
    if (this.launch && this.launch.game === game.statsId) {
      const loadMs = bounded(performance.now() - this.launch.at, MAX_HEALTH_MS)
      this.launch = null
      this.report(game, { event: 'game.ready', load_ms: loadMs })
    }
  }

  failed(game: HealthGame, reason: FaultReason): void {
    this.fail(game, reason, false)
  }

  /** The player gave up on the game, or closed the page; a failure being retried is final then. */
  left(game: HealthGame): void {
    this.settleRetry(game, false)
  }

  /** The start ended before the engine ran a game. */
  refused(game: HealthGame, reason: Refusal): void {
    this.launching(game)
    this.fail(game, reason, false)
  }

  ended(game: HealthGame, turn: number, maxWaitMs: number): void {
    // The retry can replay the answer that ends the game, with no decision after it.
    this.settleRetry(game, true)
    this.finished.add(game.statsId)
    this.report(game, {
      event: 'game.ended',
      turn: bounded(turn, MAX_HEALTH_TURN),
      max_wait_ms: bounded(maxWaitMs, MAX_HEALTH_MS),
    })
  }

  private settleRetry(game: HealthGame, saved: boolean): void {
    if (this.retry && this.retry.game === game.statsId) {
      const { reason } = this.retry
      this.retry = null
      this.fail(game, reason, saved)
    }
  }

  private fail(game: HealthGame, reason: Failed['reason'], saved: boolean): void {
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
      if (this.retry?.game === game.statsId) {
        this.retry = null
      }
    }
    this.report(game, { event: 'game.failed', phase, reason, saved, match_id: game.matchId })
  }

  private report(game: HealthGame, outcome: object): void {
    const { browser_family, browser_version, os_family } = browserEnvironment()
    this.send({
      ...outcome,
      page_release: ANALYTICS_RELEASE,
      browser: browser_family,
      browser_version,
      os: os_family,
      device: engineDeviceClass(),
      game_type: game.gameType,
    })
  }
}

export const gameHealth = new GameHealth()
