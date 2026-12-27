import { z } from 'zod'
import { deviceId, isOperator, sessionPlayer } from '../auth/routes.ts'
import { type WebAuth } from '../auth/web-auth.ts'
import { REPLAY_PREFIX_MISSING, REPLAY_RESTART } from '../contract/replay-delivery.ts'
import {
  BadRequest,
  ResponseError,
  empty,
  json,
  readBounded,
  readJson,
  text,
  type Context,
  type Routes,
} from '../platform/http.ts'
import { Logger } from '../platform/log.ts'
import { ReplayAdmission } from './admission.ts'
import type { ReplayArchive } from './archive.ts'
import { BROWSER_MATCH_ID, InvalidReplay, UUID_PATTERN } from './journal.ts'
import { ReplayStorageCapacityExceeded } from './quota.ts'
import { ReplayPrefixMissing, ReplayRestartConflict } from './restart.ts'
import { ReplayJournalRetired, ReplayStorageBusy, type MatchReplayStore } from './store.ts'

export const MAX_BROWSER_REPLAY_CHUNK_BYTES = 4 * 1024 * 1024

/** Storage outcomes with fixed responses; anything else follows the shared error mapping. */
async function storage<T>(action: () => Promise<T>): Promise<T> {
  try {
    return await action()
  } catch (cause) {
    if (cause instanceof ReplayStorageBusy) {
      throw new ResponseError(
        () => text(503, cause.message, { 'Retry-After': '10' }),
        cause.message,
      )
    }
    if (cause instanceof ReplayStorageCapacityExceeded) {
      throw new ResponseError(
        () => text(503, cause.message, { 'Retry-After': '60' }),
        cause.message,
      )
    }
    if (cause instanceof ReplayJournalRetired || cause instanceof ReplayRestartConflict) {
      throw new ResponseError(() => text(409, cause.message), cause.message)
    }
    if (cause instanceof InvalidReplay) {
      throw new BadRequest(cause.message, { cause })
    }
    throw cause
  }
}

const log = new Logger('forge.web.server.match.BrowserReplayRoutes')

const AFTER_SEQ = /^[+-]?\d{1,18}$/

const pinRequest = z.object({ reportId: z.string() })
const deleteRequest = z
  .object({ deviceId: z.uuid().toLowerCase(), accountId: z.uuid().toLowerCase() })
  .partial()
  .refine((player) => player.deviceId ?? player.accountId)

export function replayRoutes(
  auth: WebAuth,
  store: MatchReplayStore,
  operatorToken: string,
  admission = new ReplayAdmission(),
  archive: ReplayArchive | null = null,
): Routes {
  const operatorOnly = (ctx: Context) => {
    ctx.headers.set('Cache-Control', 'no-store')
    return isOperator(ctx, operatorToken)
  }
  return {
    '/api/browser-replays/:matchId/chunks': {
      POST: async (ctx) => {
        ctx.headers.set('Cache-Control', 'no-store')
        const matchId = ctx.params['matchId'] ?? ''
        const afterSeq = ctx.req.headers.get('X-Replay-After-Seq')
        const validSeq = afterSeq !== null && AFTER_SEQ.test(afterSeq)
        let bytes = 0
        const rejected = (reason: string) =>
          log.warn('Replay chunk rejected', {
            // The path and header are caller-chosen; only well-formed values are logged.
            matchId: BROWSER_MATCH_ID.test(matchId) ? matchId : 'invalid',
            afterSeq: validSeq ? afterSeq : afterSeq === null ? 'missing' : 'invalid',
            bytes,
            reason,
          })
        try {
          const owner = {
            deviceId: deviceId(ctx),
            accountId: sessionPlayer(auth, ctx.req)?.playerId ?? null,
          }
          const rejection = admission.admit(owner.deviceId, ctx.ip)
          if (rejection !== null) {
            return empty(rejection.unavailable ? 503 : 429, {
              'Retry-After': String(rejection.retryAfterSeconds),
            })
          }
          if (!validSeq) {
            rejected('Invalid X-Replay-After-Seq')
            return empty(400)
          }
          const restartHeader = ctx.req.headers.get(REPLAY_RESTART)
          const [id, phase, extra] = restartHeader?.split(':', 3) ?? []
          if (
            restartHeader !== null &&
            (!id ||
              !UUID_PATTERN.test(id) ||
              (phase !== 'more' && phase !== 'final') ||
              extra !== undefined)
          ) {
            throw new BadRequest('Invalid replay restart')
          }
          const body = await readBounded(ctx.req, MAX_BROWSER_REPLAY_CHUNK_BYTES)
          if (body === null) {
            return empty(413)
          }
          bytes = body.length
          const seq = await storage(() =>
            store.ingestBrowserChunk(
              owner,
              matchId,
              Number(afterSeq),
              body,
              id ? { id, more: phase === 'more' } : undefined,
            ),
          )
          return text(200, String(seq))
        } catch (cause) {
          if (cause instanceof BadRequest) {
            if (cause.cause instanceof ReplayPrefixMissing) {
              ctx.headers.set(REPLAY_PREFIX_MISSING, '1')
            }
            rejected(cause.message)
          }
          throw cause
        }
      },
    },
    '/api/operator/replays/:matchId': {
      GET: async (ctx) => {
        if (!operatorOnly(ctx)) {
          return empty(404)
        }
        const matchId = ctx.params['matchId'] ?? ''
        const replay = await storage(() => store.export(matchId))
        if (replay === null) {
          return empty(404)
        }
        return json(replay, 200, {
          'Content-Disposition': `attachment; filename=${matchId}.greplay.json`,
        })
      },
    },
    '/api/operator/replays/:matchId/pin': {
      POST: async (ctx) => {
        if (!operatorOnly(ctx)) {
          return empty(404)
        }
        const { reportId } = await readJson(ctx, pinRequest)
        const pinned = await storage(() => store.pin(ctx.params['matchId'] ?? '', reportId))
        return empty(pinned ? 204 : 404)
      },
    },
    // A player asked for their games to be deleted: from the disk store, and from the archive.
    '/api/operator/player-replays/delete': {
      POST: async (ctx) => {
        if (!operatorOnly(ctx)) {
          return empty(404)
        }
        const player = await readJson(ctx, deleteRequest)
        const { deleted, failed } = await store.deletePlayer(player)
        return json({
          stored: deleted,
          failed,
          archived: archive === null ? null : await archive.deletePlayer(player),
        })
      },
    },
  }
}
