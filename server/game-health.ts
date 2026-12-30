import { readFileSync, statfsSync } from 'node:fs'
import { GameHealthInputSchema, REFUSALS, type GameHealthMessage } from './contract/game-health.ts'
import { Logger } from './platform/log.ts'
import { InMemoryRateLimiter } from './platform/rate-limit.ts'
import { empty, readBounded, type Context, type Routes } from './platform/http.ts'

const HOUR_MS = 60 * 60 * 1000
const STATE_EVERY_MS = 5 * 60 * 1000
const MIB = 1024 * 1024
export const MAX_HEALTH_BYTES = 1024

const TITLES: Record<GameHealthMessage['event'], string> = {
  'game.ready': 'Game ready',
  'game.failed': 'Game failed',
  'game.ended': 'Game ended',
  'deck.import': 'Deck import',
  'browser.unsupported': 'Browser unsupported',
}

const log = new Logger('forge.web.server.GameHealth')

function parse(body: Uint8Array): GameHealthMessage | null {
  try {
    return GameHealthInputSchema.safeParse(JSON.parse(new TextDecoder().decode(body))).data ?? null
  } catch {
    return null
  }
}

const broke = (message: GameHealthMessage) =>
  message.event === 'game.failed' && !REFUSALS.some((reason) => reason === message.reason)

/**
 * `POST /api/game-health`: writes a browser's health message as one log line, or nothing. A game
 * that broke also says whose it was: `accountOf` reads the account from the session, never from the message.
 */
export function gameHealthRoutes(
  accountOf: (req: Context['req']) => string | null,
  limiter = new InMemoryRateLimiter(),
): Routes {
  return {
    '/api/game-health': {
      POST: async (ctx) => {
        // A game sends two or three, and a household or school shares an address.
        const allowed = limiter.check(
          { key: `health:ip:${ctx.ip}`, limit: 240, windowMs: HOUR_MS },
          { key: 'health:global', limit: 10_000, windowMs: HOUR_MS },
        )
        if (!allowed) {
          return empty(429)
        }
        const body = await readBounded(ctx.req, MAX_HEALTH_BYTES)
        if (!body) {
          return empty(413)
        }
        const message = parse(body)
        if (!message) {
          return empty(400)
        }
        const account = broke(message) ? accountOf(ctx.req) : null
        log.info(TITLES[message.event], {
          ...message,
          ...(account !== null && { account_id: account }),
        })
        return empty(204)
      },
    },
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

type NewAccounts = () => { week: number; weekBefore: number }

/** A database that cannot answer leaves the counts out; the rest of the line still goes. */
function countAccounts(newAccounts: NewAccounts) {
  try {
    const { week, weekBefore } = newAccounts()
    return { new_accounts_week: week, new_accounts_week_before: weekBefore }
  } catch {
    return {}
  }
}

/** Logs the free disk of the volume that holds `directory`, free memory and how many accounts are new. */
export function logServerState(
  directory: string,
  newAccounts: NewAccounts,
  meminfo?: string,
): void {
  log.info('Server state', {
    event: 'server.state',
    disk_free_mb: freeDiskMb(directory),
    memory_free_mb: freeMemoryMb(meminfo),
    ...countAccounts(newAccounts),
  })
}

export function startServerState(directory: string, newAccounts: NewAccounts): void {
  logServerState(directory, newAccounts)
  setInterval(() => logServerState(directory, newAccounts), STATE_EVERY_MS).unref()
}
