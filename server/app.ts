import type { ServerWebSocket } from 'bun'
import type { Database } from 'bun:sqlite'
import { authRoutes, sessionPlayer } from './auth/routes.ts'
import { browserErrorRoutes } from './browser-errors.ts'
import { type WebAuth } from './auth/web-auth.ts'
import { cardImageRoutes, type CardImageIndex } from './card-images.ts'
import { courseRecordRoutes, type CourseRecordStore } from './course-records.ts'
import { deckRoutes, type DeckStore } from './decks.ts'
import { SOCKET_LIMITS } from './multiplayer/access.ts'
import type { FriendRelay } from './multiplayer/index.ts'
import { gameHealthRoutes } from './game-health.ts'
import { clientIp, json, serveRoutes, type HttpOptions, type Routes } from './platform/http.ts'
import { replayRoutes } from './replays/routes.ts'
import type { ReplayArchive } from './replays/archive.ts'
import type { ReplayAdmission } from './replays/admission.ts'
import type { MatchReplayStore } from './replays/store.ts'
import { LetterStore, letterRoutes } from './letters.ts'
import type { PodSocketData } from './multiplayer/pods/state.ts'
import type { TableSocketData } from './multiplayer/tables/lobby.ts'

export interface WebServices {
  db: Database
  auth: WebAuth
  cardImages: CardImageIndex
  decks: DeckStore
  courseRecords: CourseRecordStore
  replays: MatchReplayStore
  replayAdmission?: ReplayAdmission
  replayArchive?: ReplayArchive | null
  operatorToken: string
  /** The browser bundle's reporting DSN, which `/api/errors` forwards to; blank turns it off. */
  browserErrorsDsn?: string
}

export function productRoutes(services: WebServices, friends: FriendRelay | null = null): Routes {
  return {
    '/api/health': {
      GET: () =>
        json({
          status: 'ok',
          replay: services.replays.health(),
          ...(services.replayArchive && { replayArchive: services.replayArchive.health() }),
          ...(friends && { draftGames: friends.tables.draftGames() }),
        }),
    },
    ...authRoutes(services.auth, services.operatorToken),
    ...letterRoutes(services.auth, new LetterStore(services.db), services.operatorToken),
    ...cardImageRoutes(services.cardImages),
    ...courseRecordRoutes(services.auth, services.courseRecords),
    ...deckRoutes(services.auth, services.decks),
    ...browserErrorRoutes({ dsn: services.browserErrorsDsn ?? '' }),
    ...gameHealthRoutes(),
    ...replayRoutes(
      services.auth,
      services.replays,
      services.operatorToken,
      services.replayAdmission,
      services.replayArchive,
    ),
  }
}

type RelaySocketData = TableSocketData | PodSocketData
type RelaySocket = ServerWebSocket<RelaySocketData>

export function startHttpServer(
  services: WebServices,
  options: Omit<HttpOptions, 'playerOf'> & {
    hostname: string
    port: number
    friends?: FriendRelay | null
  },
) {
  const { hostname, port } = options
  const friends = options.friends ?? null
  const playerOf = (req: Request) => {
    try {
      return sessionPlayer(services.auth, req)?.playerId ?? null
    } catch {
      return null
    }
  }
  const { routes, fetch } = serveRoutes<RelaySocketData>(
    {
      ...productRoutes(services, friends),
      '/api/friends/availability': {
        GET: ({ req, url }) =>
          json({ enabled: friends?.available(req, url) ?? false }, 200, {
            'Cache-Control': 'no-store',
          }),
      },
      ...friends?.routes(playerOf),
    },
    { ...options, playerOf },
  )
  if (friends === null) {
    return Bun.serve<RelaySocketData>({ hostname, port, routes, fetch })
  }
  const { pods, tables } = friends
  const atTable = (socket: RelaySocket): socket is ServerWebSocket<TableSocketData> =>
    'place' in socket.data
  const atPod = (socket: RelaySocket): socket is ServerWebSocket<PodSocketData> =>
    'pod' in socket.data
  return Bun.serve<RelaySocketData>({
    hostname,
    port,
    routes,
    fetch: (req, server) => {
      const url = new URL(req.url)
      const ip = () => clientIp(req, server, options.trustProxyHeaders)
      if (pods.matches(url)) {
        return pods.upgrade(req, url, server, ip())
      }
      if (tables.matches(url)) {
        return tables.upgrade(req, url, server, ip())
      }
      return fetch(req, server)
    },
    websocket: {
      ...SOCKET_LIMITS,
      open: (socket) => {
        if (atPod(socket)) {
          return pods.open(socket)
        }
        if (atTable(socket)) {
          return tables.open(socket)
        }
      },
      message: (socket, data) => {
        if (atPod(socket)) {
          return pods.message(socket, data)
        }
        if (atTable(socket)) {
          return tables.message(socket, data)
        }
      },
      pong: (socket) => {
        socket.data.lastPong = Date.now()
      },
      close: (socket) => {
        if (atPod(socket)) {
          return pods.close(socket)
        }
        if (atTable(socket)) {
          return tables.close(socket)
        }
      },
    },
  })
}
