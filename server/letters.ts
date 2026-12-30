import type { Database } from 'bun:sqlite'
import { deviceId, isOperator, sessionPlayer } from './auth/routes.ts'
import { isGuestEmail, type WebAuth } from './auth/web-auth.ts'
import {
  SendLetterRequestInputSchema,
  type LetterReceipt,
  type PlayerLetter,
  type SendLetterRequest,
} from './contract/wire-schemas.ts'
import { javaInstant, parseInstant, writeTransaction } from './platform/db.ts'
import {
  BadRequest,
  MalformedBody,
  empty,
  json,
  readJson,
  requireRequest,
  sameOrigin,
  type Context,
  type Handler,
  type Routes,
} from './platform/http.ts'
import { InMemoryRateLimiter } from './platform/rate-limit.ts'

const LETTER_ID = /^[A-Za-z0-9_-]{1,64}$/

const DAY_MS = 24 * 60 * 60 * 1000
/** How long an operator can still see what became of a letter that expired. */
const KEPT_AFTER_EXPIRY_MS = 90 * DAY_MS
const HOUR_MS = 60 * 60 * 1000

/** Who asks for letters: the account signed in, the browser, or both. */
interface Reader {
  playerId: string | null
  deviceId: string | null
}

interface LetterRow extends PlayerLetter, Reader {
  createdAt: string
  expiresAt: string | null
  readAt: string | null
}

const COLUMNS = `id, player_id AS playerId, device_id AS deviceId, title, body, flavor,
  created_at AS createdAt, expires_at AS expiresAt, read_at AS readAt`

function stateOf(letter: LetterRow, now: number): LetterReceipt['state'] {
  if (letter.readAt !== null) {
    return 'read'
  }
  return letter.expiresAt !== null && parseInstant(letter.expiresAt) <= now ? 'expired' : 'waiting'
}

/** Short plain-text letters an operator sends to an account or a browser, each shown until it is opened or expires. */
export class LetterStore {
  private readonly db: Database

  constructor(db: Database) {
    this.db = db
  }

  /**
   * Sending an id again replaces its text and expiry until the letter is read, and keeps its place in
   * the queue. A read letter, or an id that belongs to another recipient, stays as it is.
   */
  send(id: string, letter: SendLetterRequest, now = Date.now()): 'created' | 'kept' | 'refused' {
    const { playerId = null, deviceId = null } = letter.recipient as Partial<Reader>
    const expiresAt = letter.expiresAt ? javaInstant(Date.parse(letter.expiresAt)) : null
    return writeTransaction(this.db, () => {
      this.db
        .query('DELETE FROM player_letters WHERE expires_at < ?')
        .run(javaInstant(now - KEPT_AFTER_EXPIRY_MS))
      const existing = this.find(id)
      if (existing) {
        const same = existing.playerId === playerId && existing.deviceId === deviceId
        if (!same || existing.readAt !== null) {
          return 'refused'
        }
        this.db
          .query(
            'UPDATE player_letters SET title = ?, body = ?, flavor = ?, expires_at = ? WHERE id = ?',
          )
          .run(letter.title, letter.body, letter.flavor, expiresAt, id)
        return 'kept'
      }
      this.db
        .query(
          `INSERT INTO player_letters (id, player_id, device_id, title, body, flavor, created_at, expires_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          playerId,
          deviceId,
          letter.title,
          letter.body,
          letter.flavor,
          javaInstant(now),
          expiresAt,
        )
      return 'created'
    })
  }

  private find(id: string): LetterRow | null {
    return this.db
      .query(`SELECT ${COLUMNS} FROM player_letters WHERE id = ?`)
      .get(id) as LetterRow | null
  }

  receipt(id: string, now = Date.now()): LetterReceipt | null {
    const letter = this.find(id)
    if (!letter) {
      return null
    }
    const { playerId, deviceId, createdAt, expiresAt, readAt } = letter
    const recipient = playerId !== null ? { playerId } : { deviceId: deviceId! }
    return { id, recipient, createdAt, expiresAt, readAt, state: stateOf(letter, now) }
  }

  /** Takes back a letter nobody has read. */
  withdraw(id: string): 'withdrawn' | 'read' | 'unknown' {
    return writeTransaction(this.db, () => {
      const letter = this.find(id)
      if (!letter) {
        return 'unknown'
      }
      if (letter.readAt !== null) {
        return 'read'
      }
      this.db.query('DELETE FROM player_letters WHERE id = ?').run(id)
      return 'withdrawn'
    })
  }

  /** The account's and the browser's together, in the order they were first sent, which is the order of the rows. */
  waiting({ playerId, deviceId }: Reader, now = Date.now()): PlayerLetter[] {
    const unread = this.db
      .query(
        `SELECT ${COLUMNS} FROM player_letters WHERE rowid IN (
           SELECT rowid FROM player_letters WHERE player_id = ? AND read_at IS NULL
           UNION ALL
           SELECT rowid FROM player_letters WHERE device_id = ? AND read_at IS NULL
         ) ORDER BY rowid`,
      )
      .all(playerId, deviceId) as LetterRow[]
    return unread
      .filter((letter) => stateOf(letter, now) === 'waiting')
      .map(({ id, title, body, flavor }) => ({ id, title, body, flavor }))
  }

  /**
   * False when the letter is not this reader's. Reading it again keeps the first time. A letter that
   * expired on the board counts as read.
   */
  markRead(id: string, { playerId, deviceId }: Reader, now = Date.now()): boolean {
    return (
      this.db
        .query(
          `UPDATE player_letters SET read_at = COALESCE(read_at, ?)
           WHERE id = ? AND (player_id = ? OR device_id = ?)`,
        )
        .run(javaInstant(now), id, playerId, deviceId).changes > 0
    )
  }
}

async function letterBody(ctx: Context): Promise<SendLetterRequest> {
  try {
    return await readJson(ctx, SendLetterRequestInputSchema)
  } catch (cause) {
    if (cause instanceof MalformedBody) {
      throw new BadRequest(cause.message, { cause })
    }
    throw cause
  }
}

export function letterRoutes(
  auth: WebAuth,
  letters: LetterStore,
  operatorToken: string,
  limiter = new InMemoryRateLimiter(),
): Routes {
  const uncached =
    (handler: Handler): Handler =>
    (ctx) => {
      ctx.headers.set('Cache-Control', 'no-store')
      return handler(ctx)
    }
  const operator = (handler: Handler) =>
    uncached((ctx) => (isOperator(ctx, operatorToken) ? handler(ctx) : empty(404)))
  // One request a game, and a household or school shares an address.
  const reader = (handler: (ctx: Context, reader: Reader) => Response) =>
    uncached((ctx) => {
      if (!limiter.check({ key: `letters:ip:${ctx.ip}`, limit: 240, windowMs: HOUR_MS })) {
        return empty(429)
      }
      return handler(ctx, {
        playerId: sessionPlayer(auth, ctx.req)?.playerId ?? null,
        deviceId: ctx.req.headers.has('X-Device-Id') ? deviceId(ctx) : null,
      })
    })
  const letterId = (ctx: Context) => ctx.params['id'] ?? ''
  return {
    '/api/operator/letters/:id': {
      PUT: operator(async (ctx) => {
        const id = letterId(ctx)
        requireRequest(LETTER_ID.test(id), 'Invalid letter id')
        const letter = await letterBody(ctx)
        requireRequest(
          letter.expiresAt === undefined || Date.parse(letter.expiresAt) > Date.now(),
          'The letter has already expired',
        )
        if ('playerId' in letter.recipient) {
          const player = auth.findPlayer(letter.recipient.playerId)
          if (!player || isGuestEmail(player.email)) {
            return empty(404)
          }
        }
        const result = letters.send(id, letter)
        return empty(result === 'refused' ? 409 : result === 'created' ? 201 : 200)
      }),
      GET: operator((ctx) => {
        const receipt = letters.receipt(letterId(ctx))
        return receipt ? json(receipt) : empty(404)
      }),
      DELETE: operator((ctx) => {
        const result = letters.withdraw(letterId(ctx))
        return empty(result === 'withdrawn' ? 204 : result === 'read' ? 409 : 404)
      }),
    },
    '/api/letters': {
      GET: reader((_, who) => json(letters.waiting(who))),
    },
    '/api/letters/:id/read': {
      POST: reader((ctx, who) => {
        if (!sameOrigin(ctx)) {
          return empty(403)
        }
        return empty(letters.markRead(letterId(ctx), who) ? 204 : 404)
      }),
    },
  }
}
