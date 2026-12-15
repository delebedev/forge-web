import type { Database } from 'bun:sqlite'
import { authRoutes, sessionPlayer } from './auth/routes.ts'
import { browserErrorRoutes } from './browser-errors.ts'
import { type WebAuth } from './auth/web-auth.ts'
import { cardImageRoutes, type CardImageIndex } from './card-images.ts'
import { courseRecordRoutes, type CourseRecordStore } from './course-records.ts'
import { deckRoutes, type DeckStore } from './decks.ts'
import { FriendRelay, type FriendSocketData } from './friends.ts'
import { clientIp, json, serveRoutes, type HttpOptions, type Routes } from './platform/http.ts'
import { puzzleRoutes } from './puzzles.ts'
import { replayRoutes } from './replays/routes.ts'
import type { ReplayAdmission } from './replays/admission.ts'
import type { MatchReplayStore } from './replays/store.ts'
import { roadmapRoutes } from './roadmap.ts'

export interface WebServices {
  db: Database
  auth: WebAuth
  cardImages: CardImageIndex
  decks: DeckStore
  courseRecords: CourseRecordStore
  replays: MatchReplayStore
  replayAdmission?: ReplayAdmission
  operatorToken: string
  /** The browser bundle's reporting DSN, which `/api/errors` forwards to; blank turns it off. */
  browserErrorsDsn?: string
}

export function productRoutes(services: WebServices): Routes {
  return {
    '/api/health': { GET: () => json({ status: 'ok', replay: services.replays.health() }) },
    ...authRoutes(services.auth, services.operatorToken),
    ...roadmapRoutes(services.auth, services.db),
    ...cardImageRoutes(services.cardImages),
    ...puzzleRoutes(services.auth, services.db),
    ...courseRecordRoutes(services.auth, services.courseRecords),
    ...deckRoutes(services.auth, services.decks),
    ...browserErrorRoutes({ dsn: services.browserErrorsDsn ?? '' }),
    ...replayRoutes(
      services.auth,
      services.replays,
      services.operatorToken,
      services.replayAdmission,
    ),
  }
}

export function startHttpServer(
  services: WebServices,
  options: Omit<HttpOptions, 'playerOf'> & {
    hostname: string
    port: number
    friendsPreviewOrigin?: string
  },
) {
  const { hostname, port, friendsPreviewOrigin } = options
  const friends = friendsPreviewOrigin ? new FriendRelay(friendsPreviewOrigin) : null
  const { routes, fetch } = serveRoutes<FriendSocketData>(
    {
      ...productRoutes(services),
      '/api/friends/availability': {
        GET: ({ req, url }) =>
          json({ enabled: friends?.available(req, url) ?? false }, 200, {
            'Cache-Control': 'no-store',
          }),
      },
      ...friends?.routes(),
    },
    {
      ...options,
      playerOf: (req) => {
        try {
          return sessionPlayer(services.auth, req)?.playerId ?? null
        } catch {
          return null
        }
      },
    },
  )
  if (friends === null) {
    return Bun.serve<FriendSocketData>({ hostname, port, routes, fetch })
  }
  return Bun.serve({
    hostname,
    port,
    routes,
    fetch: (req, server) => {
      const url = new URL(req.url)
      if (friends.matches(url)) {
        return friends.upgrade(req, url, server, clientIp(req, server, options.trustProxyHeaders))
      }
      return fetch(req, server)
    },
    websocket: friends.websocket,
  })
}
