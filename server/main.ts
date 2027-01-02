import { join } from 'node:path'
import { startHttpServer } from './app.ts'
import { CourseRecordStore } from './course-records.ts'
import { devEmailSender, resendEmailSender } from './auth/email.ts'
import { WebAuth } from './auth/web-auth.ts'
import { CardImageIndex } from './card-images.ts'
import {
  ServerConfigError,
  ensureDirectories,
  playerDatabaseFile,
  resolveServerConfig,
} from './platform/config.ts'
import { openPlayerDatabase } from './platform/db.ts'
import { DeckStore } from './decks.ts'
import { GateStore } from './feature-gates.ts'
import { Multiplayer } from './multiplayer/index.ts'
import { startServerState } from './game-health.ts'
import { backendRelease } from './platform/http.ts'
import { Logger, configureLogging } from './platform/log.ts'
import { ReplayArchive, s3Bucket } from './replays/archive.ts'
import { MatchReplayStore } from './replays/store.ts'
import { closeErrorReporting, installErrorReporting } from './platform/reporting.ts'
import { PlayerCounts } from './player-counts.ts'
import { cardImagesFile } from './platform/resources.ts'
import { openPuzzleDatabase } from './puzzles.ts'

const env = process.env

let config
try {
  config = resolveServerConfig(env)
} catch (cause) {
  if (!(cause instanceof ServerConfigError)) {
    throw cause
  }
  console.error(`Configuration error: ${cause.message}`)
  process.exit(1)
}
ensureDirectories(config)
configureLogging({
  release: env['SENTRY_RELEASE'] || 'unknown',
  directory: env['LEYLINE_LOG_DIR']?.trim() || config.artifactsRoot,
})
await installErrorReporting(env)
console.log(config.report())

const db = openPlayerDatabase(playerDatabaseFile(config.stateDir))
const puzzles = openPuzzleDatabase(join(config.stateDir, 'puzzles.db'))
const { web } = config
const decks = new DeckStore(db)
const replays = new MatchReplayStore({
  root: join(config.stateDir, 'replays'),
  maxBytes: web.replayMaxBytes,
  maxMatchBytes: web.replayMaxMatchBytes,
})
const players = new PlayerCounts(join(config.stateDir, 'player-counts.db'))
const gates = new GateStore(join(config.stateDir, 'feature-gates.json'))
const archive = web.replayArchive && new ReplayArchive(replays, s3Bucket(web.replayArchive))
const auth = new WebAuth({
  db,
  secret: web.authSecret,
  sendEmail: web.resendApiKey.trim()
    ? resendEmailSender(web.resendApiKey, web.resendFrom)
    : devEmailSender,
  rateLimit: {
    enabled: web.rateLimitEnabled,
    loginLimit: web.rateLimit,
    loginWindowMs: web.rateLimitWindowMs,
  },
  fixedLoginCode: web.loginCode.trim() || null,
})
const multiplayer = new Multiplayer(web.friendsPreviewOrigin, join(config.stateDir, 'tables.json'))
const server = startHttpServer(
  {
    db,
    auth,
    cardImages: await CardImageIndex.load(cardImagesFile),
    decks,
    courseRecords: new CourseRecordStore(db),
    replays,
    players,
    replayArchive: archive,
    gates,
    loadingMessagesPath: join(config.stateDir, 'loading-messages.json'),
    puzzles,
    operatorToken: web.replayOperatorToken,
    browserErrorsDsn: web.browserErrorsDsn,
  },
  {
    hostname: web.host,
    port: web.port,
    multiplayer,
    release: backendRelease(env),
    // Enable only when the backend accepts connections exclusively from its edge proxy.
    trustProxyHeaders: env['FORGE_WEB_TRUST_PROXY_HEADERS'] === 'true',
  },
)
new Logger('io.ktor.server.Application').info(`Responding at http://${web.host}:${server.port}`)
startServerState(config.stateDir, {
  newAccounts: () => auth.newAccounts(),
  players: () => players.counts(),
})
replays.startMaintenance()
// An older server may still write to the state folder. What it wrote since the start is indexed here, and only
// then may games be archived and removed.
void multiplayer.waitForHandover().then(() => {
  replays.startMaintenance()
  archive?.start()
})

const stop = async () => {
  archive?.close()
  // A server that takes over reads the state folder once the relay has written its file.
  await replays.close()
  multiplayer.stop()
  await server.stop()
  db.close()
  puzzles.close()
  players.close()
  gates.close()
  await closeErrorReporting()
  process.exit(0)
}
process.on('SIGTERM', stop)
process.on('SIGINT', stop)
