// Operator checks remain isolated for this tab across navigation.
try {
  if (new URL(window.location.href).searchParams.get('traffic') === 'smoke') {
    window.sessionStorage.setItem('forgeweb:telemetry:test', 'true')
  }
} catch {
  // Session storage may be unavailable.
}
// The production routes of client/src/app/routes.ts; a `:param` segment reports as its name.
const ROUTE_PATTERNS = [
  '/',
  '/commander',
  '/playtest',
  '/about',
  '/privacy',
  '/changelog',
  '/login',
  '/puzzles',
  '/challenge/:challengeId',
  '/play/game',
  '/play/limited',
  '/play/friends',
  '/play/table',
  '/play/replay',
  '/decks/:deckId',
  '/decks',
  '/match/:matchId',
].map((pattern) => pattern.split('/').filter(Boolean))

/** The route pattern a pathname resolves to, matched like the app router; else `/not-found`. */
window.forgeWebAnalyticsPath = function (pathname) {
  const parts = pathname.split('/').filter(Boolean)
  const route = ROUTE_PATTERNS.find(
    (pattern) =>
      pattern.length === parts.length &&
      pattern.every((segment, index) => segment.startsWith(':') || segment === parts[index]),
  )
  return route ? '/' + route.join('/') : '/not-found'
}

// Remember how the document opened, even if a match later enters fullscreen.
const forgeWebDisplayMode =
  window.navigator?.standalone === true ||
  window.matchMedia?.('(display-mode: standalone), (display-mode: window-controls-overlay)').matches
    ? 'pwa'
    : 'browser'

const positionPath = /^\/play\/position(\/|$)/
const positionDocument = positionPath.test(window.location.pathname)
// An old invite may still open a 404 with the code in its address.
const tableDocument = /^\/play\/(friends?|table)(\/|$)/.test(window.location.pathname)

const tableGameEvents = ['game-start', 'game-first-action', 'game-complete']
// Carries its attempt id only, at a table and elsewhere.
const turnTen = 'turn-10'

// Runs before the external tracker so the first pageview follows the same policy.
window.forgeWebBeforeAnalytics = function (type, payload) {
  if (positionDocument || window.location.hostname !== 'forgeweb.app') {
    return false
  }
  // Private tables count page views, without their invite, and each player's own game.
  // Session replay needs a page view to start.
  if (
    tableDocument &&
    (type !== 'event' ||
      (payload.name &&
        payload.name !== turnTen &&
        !(tableGameEvents.includes(payload.name) && payload.data?.table_role)))
  ) {
    return false
  }
  try {
    let path = new URL(payload.url, window.location.origin).pathname
    if (positionPath.test(path) || path === '/dev' || path.startsWith('/dev/')) {
      return false
    }
    // The tracker reads the address before the app moves a returning player from Home to Play.
    if (path === '/' && window.forgeWebSkippedLanding) {
      path = '/play/game'
    }
    path = window.forgeWebAnalyticsPath(path)

    let smoke = false
    try {
      smoke = window.sessionStorage.getItem('forgeweb:telemetry:test') === 'true'
    } catch {
      // Session storage may be unavailable.
    }
    if (type === 'performance' && smoke) {
      return false
    }
    let referrer = ''
    try {
      if (payload.referrer) {
        referrer = new URL(payload.referrer).origin
      }
    } catch {
      // Ignore malformed referrers.
    }
    return Object.assign({}, payload, {
      url: path,
      title: 'Forge Web ' + path,
      referrer,
      tag: smoke ? 'smoke' : 'production',
      data:
        payload.name === turnTen
          ? payload.data
          : Object.assign({}, payload.data, {
              traffic: smoke ? 'smoke' : 'production',
              ...(type === 'event' ? { display_mode: forgeWebDisplayMode } : {}),
            }),
    })
  } catch {
    return false
  }
}
