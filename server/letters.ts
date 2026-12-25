import type { Database } from 'bun:sqlite'
import { isOperator, requirePlayer } from './auth/routes.ts'
import { isGuestEmail, type WebAuth } from './auth/web-auth.ts'
import {
  SendLetterRequestInputSchema,
  type LetterReceipt,
  type PlayerLetter,
  type SendLetterRequest,
} from './contract/wire-schemas.ts'
import { javaInstant, writeTransaction } from './platform/db.ts'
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

const LETTER_ID = /^[A-Za-z0-9_-]{1,64}$/

/** Short plain-text letters an operator sends to a player, each shown until the player opens it. */
export class LetterStore {
  private readonly db: Database

  constructor(db: Database) {
    this.db = db
  }

  /**
   * Sending an id again replaces its text while the letter waits, and keeps its place in the queue.
   * A read letter, or an id that belongs to another player, stays as it is.
   */
  send(id: string, letter: SendLetterRequest, now = Date.now()): 'created' | 'kept' | 'refused' {
    return writeTransaction(this.db, () => {
      const existing = this.receipt(id)
      if (existing) {
        if (existing.playerId !== letter.playerId || existing.readAt !== null) {
          return 'refused'
        }
        this.db
          .query('UPDATE player_letters SET title = ?, body = ?, flavor = ? WHERE id = ?')
          .run(letter.title, letter.body, letter.flavor, id)
        return 'kept'
      }
      this.db
        .query(
          'INSERT INTO player_letters (id, player_id, title, body, flavor, created_at) VALUES (?, ?, ?, ?, ?, ?)',
        )
        .run(id, letter.playerId, letter.title, letter.body, letter.flavor, javaInstant(now))
      return 'created'
    })
  }

  receipt(id: string): LetterReceipt | null {
    return this.db
      .query(
        'SELECT id, player_id AS playerId, created_at AS createdAt, read_at AS readAt FROM player_letters WHERE id = ?',
      )
      .get(id) as LetterReceipt | null
  }

  /** Takes back a letter nobody has read. */
  withdraw(id: string): 'withdrawn' | 'read' | 'unknown' {
    return writeTransaction(this.db, () => {
      const letter = this.receipt(id)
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

  /** In the order they were first sent, which is the order of the rows. */
  unread(playerId: string): PlayerLetter[] {
    return this.db
      .query(
        'SELECT id, title, body, flavor FROM player_letters WHERE player_id = ? AND read_at IS NULL ORDER BY rowid',
      )
      .all(playerId) as PlayerLetter[]
  }

  /** False when the letter is not this player's. Reading it again keeps the first time. */
  markRead(id: string, playerId: string, now = Date.now()): boolean {
    return (
      this.db
        .query(
          'UPDATE player_letters SET read_at = COALESCE(read_at, ?) WHERE id = ? AND player_id = ?',
        )
        .run(javaInstant(now), id, playerId).changes > 0
    )
  }
}

async function letterBody(ctx: Context): Promise<SendLetterRequest> {
  const type = ctx.req.headers.get('Content-Type') ?? ''
  requireRequest(/^application\/json\s*(;|$)/i.test(type), 'A letter is sent as JSON')
  try {
    return await readJson(ctx, SendLetterRequestInputSchema)
  } catch (cause) {
    if (cause instanceof MalformedBody) {
      throw new BadRequest(cause.message, { cause })
    }
    throw cause
  }
}

export function letterRoutes(auth: WebAuth, letters: LetterStore, operatorToken: string): Routes {
  const uncached =
    (handler: Handler): Handler =>
    (ctx) => {
      ctx.headers.set('Cache-Control', 'no-store')
      return handler(ctx)
    }
  const operator = (handler: Handler) =>
    uncached((ctx) => (isOperator(ctx, operatorToken) ? handler(ctx) : empty(404)))
  const letterId = (ctx: Context) => ctx.params['id'] ?? ''
  return {
    '/api/operator/letters/:id': {
      PUT: operator(async (ctx) => {
        const id = letterId(ctx)
        requireRequest(LETTER_ID.test(id), 'Invalid letter id')
        const letter = await letterBody(ctx)
        const player = auth.findPlayer(letter.playerId)
        if (!player || isGuestEmail(player.email)) {
          return empty(404)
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
      GET: uncached((ctx) => json(letters.unread(requirePlayer(auth, ctx).playerId))),
    },
    '/api/letters/:id/read': {
      POST: uncached((ctx) => {
        const { playerId } = requirePlayer(auth, ctx)
        if (!sameOrigin(ctx)) {
          return empty(403)
        }
        return empty(letters.markRead(letterId(ctx), playerId) ? 204 : 404)
      }),
    },
  }
}
