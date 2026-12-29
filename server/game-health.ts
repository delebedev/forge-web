import { readFileSync, statfsSync } from 'node:fs'
import { GameHealthInputSchema, type GameHealthMessage } from './contract/game-health.ts'
import { Logger } from './platform/log.ts'
import { InMemoryRateLimiter } from './platform/rate-limit.ts'
import { empty, readBounded, type Routes } from './platform/http.ts'

const HOUR_MS = 60 * 60 * 1000
const STATE_EVERY_MS = 5 * 60 * 1000
const MIB = 1024 * 1024
export const MAX_HEALTH_BYTES = 1024

const TITLES: Record<GameHealthMessage['event'], string> = {
  'game.ready': 'Game ready',
  'game.failed': 'Game failed',
  'game.ended': 'Game ended',
}

const log = new Logger('forge.web.server.GameHealth')

function parse(body: Uint8Array): GameHealthMessage | null {
  try {
    return GameHealthInputSchema.safeParse(JSON.parse(new TextDecoder().decode(body))).data ?? null
  } catch {
    return null
  }
}

/** `POST /api/game-health`: writes a browser's health message as one log line, or nothing. */
export function gameHealthRoutes(limiter = new InMemoryRateLimiter()): Routes {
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
        log.info(TITLES[message.event], message)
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

/** Logs the free disk of the volume that holds `directory`, and free memory. */
export function logServerState(directory: string, meminfo?: string): void {
  log.info('Server state', {
    event: 'server.state',
    disk_free_mb: freeDiskMb(directory),
    memory_free_mb: freeMemoryMb(meminfo),
  })
}

export function startServerState(directory: string): void {
  logServerState(directory)
  setInterval(() => logServerState(directory), STATE_EVERY_MS).unref()
}
