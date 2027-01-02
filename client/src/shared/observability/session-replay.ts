/**
 * Session replay is off (`SESSION_REPLAY`): the page neither loads Umami's recorder nor touches
 * `fetch`. When on, the recorder keeps how the app looked and was used in every visit, and nothing
 * of a game.
 *
 * - `startSessionReplay` (`main.ts`) loads the recorder once the page is idle.
 * - `pauseSessionReplay` (`GrePlay`, the one component every game is played in) marks when a game
 *   is open. The board's `rr-block` class keeps the recorder from working on it.
 * - `cleanUpload` checks all the recorder sends: no event from a game, no invite.
 *
 * Before turning it on, read "Session replay" in `docs/analytics.md`.
 */
import { analyticsTraffic, productionAudience, type TrafficPage } from './analytics'
import { PRIVATE_PAGES } from './private-path'

const SESSION_REPLAY = false

const UMAMI = 'https://a.forgeweb.app'
const WEBSITE_ID = '6848b600-243c-4cda-aca4-efdd3ea9ec1e'
const RECORDER = `${UMAMI}/recorder.js?v=3.3.1`
/** Replays and heatmaps both go here. */
const UPLOAD = `${UMAMI}/api/record`

let waiting = false
const games: { from: number; to: number }[] = []

const duringGame = (time: number) => games.some(({ from, to }) => time >= from && time <= to)

/** Previews, development routes, linked positions and operator smoke stay out. */
export function sessionReplayAllowed(
  page: TrafficPage & { location: Pick<Location, 'hostname' | 'pathname'> },
  production: boolean,
): boolean {
  const { hostname, pathname } = page.location
  return (
    productionAudience({ production, hostname, smoke: analyticsTraffic(page) === 'smoke' }) &&
    !/^\/(dev|replay|play\/position)(\/|$)/.test(pathname)
  )
}

export function startSessionReplay(on: boolean = SESSION_REPLAY): void {
  if (!on || !sessionReplayAllowed(window, import.meta.env.PROD)) {
    return
  }
  waiting = true
  guardUploads(window)
  if (document.readyState === 'complete') {
    whenIdle(loadRecorder)
  } else {
    window.addEventListener('load', () => whenIdle(loadRecorder), { once: true })
  }
}

/** Call when a game opens; call the result when the player leaves it. */
export function pauseSessionReplay(): () => void {
  const game = { from: Date.now(), to: Infinity }
  games.push(game)
  return () => {
    game.to = Date.now()
    whenIdle(loadRecorder)
  }
}

/** Once per page, and not in a game: a page that opens in one waits for its end. */
function loadRecorder(): void {
  if (!waiting || duringGame(Date.now())) {
    return
  }
  if (/^\/(match|challenge)\//.test(window.location.pathname)) {
    // A game's own address: its board is on the way, or the player is about to go elsewhere.
    setTimeout(loadRecorder, 1000)
    return
  }
  waiting = false
  const script = document.createElement('script')
  script.src = RECORDER
  script.dataset['websiteId'] = WEBSITE_ID
  document.head.append(script)
}

/** The recorder has no hook for what it sends, so its uploads are changed on their way out. */
function guardUploads(target: { fetch: typeof fetch }): void {
  const send = target.fetch.bind(target)
  const guarded = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    if (input !== UPLOAD) {
      return send(input, init)
    }
    const body = cleanUpload(init?.body)
    return body
      ? send(input, { ...init, body })
      : Promise.resolve(new Response(null, { status: 204 }))
  }
  target.fetch = Object.assign(guarded, target.fetch)
}

/** A table's or position's address carries its invite after the `#`, also inside a link or `returnTo`. */
const INVITE = new RegExp(
  String.raw`(play(?:/|%2F)(?:${PRIVATE_PAGES})(?:(?!#|%23)[^"\\\s])*)(?:#|%23)[^"\\\s&]*`,
  'gi',
)

type ReplayEvent = { timestamp: number; data?: { positions?: { timeOffset: number }[] } }

/** Mouse moves go out in batches stamped at their end; `timeOffset` leads back to the first one. */
const began = ({ timestamp, data }: ReplayEvent) =>
  timestamp + (data?.positions?.[0]?.timeOffset ?? 0)

/**
 * The upload without events from a game and without invites; null when nothing is left or it cannot
 * be read. `rr-block` alone is not enough: it still lets mouse moves, clicks and overlays through.
 */
export function cleanUpload(body: unknown): string | null {
  try {
    const upload = JSON.parse(String(body)) as { payload: { events: ReplayEvent[] } }
    upload.payload.events = upload.payload.events.filter(
      (event) => !duringGame(event.timestamp) && !duringGame(began(event)),
    )
    return upload.payload.events.length ? JSON.stringify(upload).replace(INVITE, '$1') : null
  } catch {
    return null
  }
}

function whenIdle(run: () => void): void {
  if (typeof requestIdleCallback === 'function') {
    requestIdleCallback(run)
  } else {
    setTimeout(run, 1000)
  }
}
