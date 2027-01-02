import type { Database } from 'bun:sqlite'
import { authRoutes, sessionPlayer } from './auth/routes.ts'
import { browserErrorRoutes } from './browser-errors.ts'
import { isGuestEmail, type WebAuth } from './auth/web-auth.ts'
import { cardImageRoutes, type CardImageIndex } from './card-images.ts'
import { courseRecordRoutes, type CourseRecordStore } from './course-records.ts'
import { gateRoutes, type GateStore } from './feature-gates.ts'
import { deckRoutes, type DeckStore } from './decks.ts'
import { Multiplayer } from './multiplayer/index.ts'
import { gameHealthRoutes } from './game-health.ts'
import { json, type HttpOptions, type Routes } from './platform/http.ts'
import { replayRoutes } from './replays/routes.ts'
import type { ReplayArchive } from './replays/archive.ts'
import type { ReplayAdmission } from './replays/admission.ts'
import type { MatchReplayStore } from './replays/store.ts'
import type { PlayerCounts } from './player-counts.ts'
import { LetterStore, letterRoutes } from './letters.ts'
import { loadingMessageRoutes } from './loading-messages.ts'
import { puzzleRoutes } from './puzzles.ts'

export interface WebServices {
  db: Database
  auth: WebAuth
  cardImages: CardImageIndex
  decks: DeckStore
  courseRecords: CourseRecordStore
  replays: MatchReplayStore
  /** Without it, players are not counted. */
  players?: PlayerCounts
  replayAdmission?: ReplayAdmission
  replayArchive?: ReplayArchive | null
  gates: GateStore
  loadingMessagesPath: string
  puzzles: Database
  operatorToken: string
  /** The browser bundle's reporting DSN, which `/api/errors` forwards to; blank turns it off. */
  browserErrorsDsn?: string
}

/** The account signed in, or null: also for a guest, and when the session cannot be read. */
function accountOf(auth: WebAuth, req: Request): string | null {
  try {
    const player = sessionPlayer(auth, req)
    return player && !isGuestEmail(player.email) ? player.playerId : null
  } catch {
    return null
  }
}

function productRoutes(services: WebServices, multiplayer: Multiplayer): Routes {
  return {
    '/api/health': {
      GET: () =>
        json({
          status: 'ok',
          replay: services.replays.health(),
          ...(services.replayArchive && { replayArchive: services.replayArchive.health() }),
          ...multiplayer.health(),
        }),
    },
    ...authRoutes(services.auth, services.operatorToken),
    ...letterRoutes(services.auth, new LetterStore(services.db), services.operatorToken),
    ...gateRoutes(services.gates, services.operatorToken),
    ...loadingMessageRoutes(services.loadingMessagesPath, services.operatorToken),
    ...puzzleRoutes(services.puzzles, services.operatorToken),
    ...cardImageRoutes(services.cardImages),
    ...courseRecordRoutes(services.auth, services.courseRecords),
    ...deckRoutes(services.auth, services.decks),
    ...browserErrorRoutes({ dsn: services.browserErrorsDsn ?? '' }),
    ...gameHealthRoutes((req) => accountOf(services.auth, req), services.players),
    ...replayRoutes(
      services.replays,
      services.operatorToken,
      services.replayAdmission,
      services.replayArchive,
    ),
  }
}

export function startHttpServer(
  services: WebServices,
  options: Omit<HttpOptions, 'playerOf'> & {
    hostname: string
    port: number
    multiplayer?: Multiplayer
  },
) {
  const { hostname, port, multiplayer = new Multiplayer(), ...http } = options
  const playerOf = (req: Request) => {
    try {
      return sessionPlayer(services.auth, req)?.playerId ?? null
    } catch {
      return null
    }
  }
  return Bun.serve({
    hostname,
    port,
    ...multiplayer.serveOptions(productRoutes(services, multiplayer), { ...http, playerOf }),
  })
}
