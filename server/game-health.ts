import { readFileSync, statfsSync } from 'node:fs'
import type { GateAnswer } from './contract/feature-gates.ts'
import { GameHealthInputSchema, REFUSALS, type GameHealthMessage } from './contract/game-health.ts'
import { Logger, type LogFields } from './platform/log.ts'
import type { PlayerCounts, PlayersSeen } from './player-counts.ts'
import { InMemoryRateLimiter } from './platform/rate-limit.ts'
import { empty, readBounded, type Context, type Routes } from './platform/http.ts'

const HOUR_MS = 60 * 60 * 1000
const STATE_EVERY_MS = 5 * 60 * 1000
const MIB = 1024 * 1024
export const MAX_HEALTH_BYTES = 1024
export const HEALTH_PER_ADDRESS = 240
export const HEALTH_GLOBAL = 10_000

const TITLES: Record<GameHealthMessage['event'], string> = {
  'table.trace': 'Table observation',
  'game.ready': 'Game ready',
  'game.failed': 'Game failed',
  'game.catalog-timeout': 'Card lookup timed out',
  'game.ended': 'Game ended',
  'game.slow': 'Game slow',
  'game.vanished': 'Game vanished',
  'deck.import': 'Deck import',
  'browser.unsupported': 'Browser unsupported',
  'nearby.pair': 'Nearby pairing',
  'nearby.upgrade': 'Nearby upgrade',
  'nearby.seat': 'Nearby seat',
}

const log = new Logger('forge.web.server.GameHealth')

function parse(body: Uint8Array): GameHealthMessage | null {
  try {
    return GameHealthInputSchema.safeParse(JSON.parse(new TextDecoder().decode(body))).data ?? null
  } catch {
    return null
  }
}

/** The log is flat: `gates: { x: 'on' }` becomes `gate_x=on`, as in Umami and on browser errors. */
const gateFields = (gates: Record<string, GateAnswer> = {}): LogFields =>
  Object.fromEntries(Object.entries(gates).map(([name, answer]) => [`gate_${name}`, answer]))

const broke = (message: GameHealthMessage) =>
  message.event === 'game.failed' && !REFUSALS.some((reason) => reason === message.reason)

/**
 * Each health endpoint writes a browser's health message as one log line, or nothing. A game
 * that broke also says whose it was: `accountOf` reads the account from the session, never from the message.
 * A game that is ready counts its player, and the log line leaves out who that is.
 */
export function gameHealthRoutes(
  accountOf: (req: Context['req']) => string | null,
  players?: Pick<PlayerCounts, 'seen'>,
  limiter = new InMemoryRateLimiter(),
): Routes {
  // Select the budget before reading a body. A busy table cannot crowd out failures or starts.
  const traces = new InMemoryRateLimiter()
  const accept = (bucket: 'health' | 'trace') => async (ctx: Context) => {
    const budget = bucket === 'trace' ? traces : limiter
    const allowed = budget.check(
      { key: `${bucket}:ip:${ctx.ip}`, limit: HEALTH_PER_ADDRESS, windowMs: HOUR_MS },
      { key: `${bucket}:global`, limit: HEALTH_GLOBAL, windowMs: HOUR_MS },
    )
    if (!allowed) {
      return empty(429)
    }
    const body = await readBounded(ctx.req, MAX_HEALTH_BYTES)
    if (!body) {
      return empty(413)
    }
    const message = parse(body)
    if (!message || (message.event === 'table.trace') !== (bucket === 'trace')) {
      return empty(400)
    }
    if (message.event === 'game.ready') {
      const { device_id: device, gates, ...line } = message
      players?.seen(accountOf(ctx.req), device)
      log.info(TITLES[message.event], { ...line, ...gateFields(gates) })
      return empty(204)
    }
    const { gates, ...line } = { gates: undefined, ...message }
    const account = broke(message) ? accountOf(ctx.req) : null
    log.info(TITLES[message.event], {
      ...line,
      ...gateFields(gates),
      ...(account !== null && { account_id: account }),
    })
    return empty(204)
  }
  return {
    '/api/game-health': { POST: accept('health') },
    '/api/table-trace': { POST: accept('trace') },
  }
}

/** Memory the host can still give out, in MiB; undefined where the system has no such file. */
export function freeMemoryMb(file = '/proc/meminfo'): number | undefined {
  try {
    const kib = /^MemAvailable:\s+(\d+) kB$/m.exec(readFileSync(file, 'utf8'))?.[1]
    return kib === undefined ? undefined : Math.floor(Number(kib) / 1024)
  } catch {
    return undefined
  }
}

function freeDiskMb(directory: string): number | undefined {
  try {
    const { bavail, bsize } = statfsSync(directory)
    return Math.floor((bavail * bsize) / MIB)
  } catch {
    return undefined
  }
}

/** Who came: read for each state line. */
export type Counts = {
  newAccounts(): { week: number; weekBefore: number }
  players(): PlayersSeen
}

/** A database that cannot answer leaves its counts out; the rest of the line still goes. */
function counted(count: () => Record<string, number>): Record<string, number> {
  try {
    return count()
  } catch {
    return {}
  }
}

/**
 * Logs the free disk of the volume that holds `directory`, free memory, how many accounts are new
 * and how many people started a game in this hour and day so far, and in the ones before (UTC).
 */
export function logServerState(directory: string, counts: Counts, meminfo?: string): void {
  log.info('Server state', {
    event: 'server.state',
    disk_free_mb: freeDiskMb(directory),
    memory_free_mb: freeMemoryMb(meminfo),
    ...counted(() => {
      const { week, weekBefore } = counts.newAccounts()
      return { new_accounts_week: week, new_accounts_week_before: weekBefore }
    }),
    ...counted(() => {
      const { hour, day, lastHour, lastDay } = counts.players()
      return {
        players_hour_registered: hour.registered,
        players_hour_guest: hour.guest,
        players_day_registered: day.registered,
        players_day_guest: day.guest,
        players_last_hour_registered: lastHour.registered,
        players_last_hour_guest: lastHour.guest,
        ...(lastDay && {
          players_last_day_registered: lastDay.registered,
          players_last_day_guest: lastDay.guest,
        }),
      }
    }),
  })
}

export function startServerState(directory: string, counts: Counts): void {
  logServerState(directory, counts)
  setInterval(() => logServerState(directory, counts), STATE_EVERY_MS).unref()
}
