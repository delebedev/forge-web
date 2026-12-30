import type { Database } from 'bun:sqlite'
import { z, type ZodType } from 'zod'
import { requireOwnedPlayer, requirePlayer } from './auth/routes.ts'
import { type WebAuth } from './auth/web-auth.ts'
import { writeTransaction } from './platform/db.ts'
import {
  MalformedBody,
  ResponseError,
  empty,
  json,
  readJson,
  type Context,
  type Routes,
} from './platform/http.ts'
import { Logger } from './platform/log.ts'
import {
  CreateDeckRequestInputSchema,
  MAX_DECKS,
  MAX_DECK_NAME_LENGTH,
  type CreateDeckRequest,
  type DeckView,
  type ParseDecklistErrorResponse,
  UpdateDeckRequestInputSchema,
  type UpdateDeckRequest,
  type WebDeckCard,
} from './contract/wire-schemas.ts'

export type DeckCard = WebDeckCard
/** A deck save with the contract's defaults applied. */
export type DeckRequest = Required<Omit<CreateDeckRequest, 'companions'>> &
  Pick<CreateDeckRequest, 'companions'>

function withDefaults(request: CreateDeckRequest): DeckRequest {
  return {
    ...request,
    format: request.format ?? 'Standard',
    sideboard: request.sideboard ?? [],
    commandZone: request.commandZone ?? [],
  }
}

export const OUT_OF_DATE_DECK_SAVE =
  'This page is out of date. Reload the page, then save your deck again.'
const MAX_SECTION_CARDS = 250
const MAX_COMMANDERS = 2
const MAX_CARD_NAME_LENGTH = 200
const FORMATS = new Set([
  'Standard',
  'Historic',
  'Explorer',
  'Timeless',
  'Alchemy',
  'Brawl',
  'Commander',
])

const requestLog = new Logger('io.ktor.server.Application')

/** A rejected deck save, answered 400 with every reason. */
export function deckRejected(errors: string[]): ResponseError {
  return new ResponseError(
    () => json({ errors } satisfies ParseDecklistErrorResponse, 400),
    errors.join(' '),
    (ctx) =>
      requestLog.warn(
        `Deck rejected on ${ctx.req.method} ${ctx.url.pathname}: [${errors.join(', ')}]`,
      ),
  )
}

/** The server checks only the shape, section sizes and the per-account deck count; the browser checks legality. */
export function validateDeck(request: DeckRequest): void {
  const errors: string[] = []
  if (request.name.trim() === '' || request.name.length > MAX_DECK_NAME_LENGTH) {
    errors.push(`Deck name must be 1 to ${MAX_DECK_NAME_LENGTH} characters.`)
  }
  if (!FORMATS.has(request.format)) {
    errors.push(`Unsupported deck format: ${request.format.slice(0, MAX_CARD_NAME_LENGTH)}`)
  }
  for (const [label, cards, limit] of [
    ['Main deck', request.mainDeck, MAX_SECTION_CARDS],
    ['Sideboard', request.sideboard, MAX_SECTION_CARDS],
    ['Command zone', request.commandZone, MAX_COMMANDERS],
    ['Companion', request.companions ?? [], 1],
  ] as const) {
    const invalid = cards.some(
      (card) =>
        card.cardName.trim() === '' ||
        card.cardName.length > MAX_CARD_NAME_LENGTH ||
        card.quantity < 1 ||
        card.quantity > limit,
    )
    if (invalid) {
      errors.push(`${label} has an invalid card row.`)
    } else if (cards.reduce((sum, card) => sum + card.quantity, 0) > limit) {
      errors.push(`${label} holds at most ${limit} cards.`)
    }
  }
  if (errors.length > 0) {
    throw deckRejected(errors)
  }
}

interface DeckRow {
  deck_id: string
  player_id: string
  name: string
  format: string
  cards: string
}

interface CardsBlob {
  MainDeck?: DeckCard[]
  Sideboard?: DeckCard[]
  CommandZone?: DeckCard[]
  Companions?: DeckCard[]
}

/** The stored blob omits empty sections, as the previous server wrote it. */
function encodeCards(
  mainDeck: DeckCard[],
  sideboard: DeckCard[],
  commandZone: DeckCard[],
  companions: DeckCard[],
) {
  const blob: CardsBlob = {}
  const rows = (cards: DeckCard[]) =>
    cards.map(({ cardName, quantity, printing }) => ({ cardName, quantity, printing }))
  if (mainDeck.length) {
    blob.MainDeck = rows(mainDeck)
  }
  if (sideboard.length) {
    blob.Sideboard = rows(sideboard)
  }
  if (commandZone.length) {
    blob.CommandZone = rows(commandZone)
  }
  if (companions.length) {
    blob.Companions = rows(companions)
  }
  return JSON.stringify(blob)
}

function toView(row: DeckRow): DeckView {
  const blob = JSON.parse(row.cards) as CardsBlob
  return {
    id: row.deck_id,
    playerId: row.player_id,
    name: row.name,
    format: row.format,
    mainDeck: blob.MainDeck ?? [],
    sideboard: blob.Sideboard ?? [],
    commandZone: blob.CommandZone ?? [],
    ...(blob.Companions && { companions: blob.Companions }),
  }
}

type DeckContents = Pick<
  DeckView,
  'name' | 'format' | 'mainDeck' | 'sideboard' | 'commandZone' | 'companions'
>

const sameContents = (a: DeckContents, b: DeckContents) =>
  a.name === b.name &&
  a.format === b.format &&
  encodeCards(a.mainDeck, a.sideboard, a.commandZone, a.companions ?? []) ===
    encodeCards(b.mainDeck, b.sideboard, b.commandZone, b.companions ?? [])

const tileName = (request: DeckRequest) =>
  (request.commandZone[0] ?? request.mainDeck[0])?.cardName ?? ''
const COLUMNS = 'deck_id, player_id, name, format, cards'

/** Saved decks by card name. */
export class DeckStore {
  private readonly db: Database
  private readonly maxDecks: number

  constructor(db: Database, maxDecks = MAX_DECKS) {
    this.db = db
    this.maxDecks = maxDecks
  }

  list(playerId: string): DeckView[] {
    return (
      this.db.query(`SELECT ${COLUMNS} FROM decks WHERE player_id = ?`).all(playerId) as DeckRow[]
    ).map(toView)
  }

  find(playerId: string, deckId: string): DeckView | null {
    const row = this.db
      .query(`SELECT ${COLUMNS} FROM decks WHERE deck_id = ? AND player_id = ?`)
      .get(deckId, playerId) as DeckRow | null
    return row && toView(row)
  }

  create(playerId: string, request: DeckRequest): DeckView {
    validateDeck(request)
    const id = crypto.randomUUID()
    return writeTransaction(this.db, () => this.insert(playerId, id, request))!
  }

  /** Null when the id is another player's. */
  private insert(playerId: string, id: string, request: DeckRequest): DeckView | null {
    const { count } = this.db
      .query('SELECT COUNT(*) AS count FROM decks WHERE player_id = ?')
      .get(playerId) as {
      count: number
    }
    if (count >= this.maxDecks) {
      throw deckRejected(['Your library is full. Delete a deck to save another.'])
    }
    this.db
      .query(
        'INSERT INTO decks (deck_id, player_id, name, tile_name, format, cards, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (deck_id) DO NOTHING',
      )
      .run(
        id,
        playerId,
        request.name,
        tileName(request),
        request.format,
        encodeCards(
          request.mainDeck,
          request.sideboard,
          request.commandZone,
          request.companions ?? [],
        ),
        new Date().toISOString(),
      )
    return this.find(playerId, id)
  }

  /**
   * Replaces a deck's contents, keeping the choice for older clients that omit it. A deck that is no
   * longer the one it `replaces` stays as it is and comes back as `newer`. With `create` a deck
   * that is not there is made under this id.
   */
  update(
    playerId: string,
    deckId: string,
    request: DeckRequest,
    replaces?: DeckContents,
    create = false,
  ): DeckView | { newer: DeckView } | null {
    validateDeck(request)
    return writeTransaction(this.db, () => {
      const row = this.db
        .query(`SELECT ${COLUMNS} FROM decks WHERE deck_id = ? AND player_id = ?`)
        .get(deckId, playerId) as DeckRow | null
      if (!row) {
        return create ? this.insert(playerId, deckId, request) : null
      }
      const current = toView(row)
      // An older tab may flush an edit without a comparison on page exit.
      // Its schema never read the printing. Retain it for cards still present.
      if (!replaces) {
        const selected = new Map(
          [
            ...current.mainDeck,
            ...current.sideboard,
            ...current.commandZone,
            ...(current.companions ?? []),
          ]
            .filter((card) => card.printing)
            .map((card) => [card.cardName, card.printing]),
        )
        const keep = (rows: DeckCard[]) =>
          rows.map((card) =>
            card.printing ? card : { ...card, printing: selected.get(card.cardName) },
          )
        request = {
          ...request,
          mainDeck: keep(request.mainDeck),
          sideboard: keep(request.sideboard),
          commandZone: keep(request.commandZone),
          companions: request.companions && keep(request.companions),
        }
      }
      const companions = request.companions ?? current.companions ?? []
      // A legacy page cannot compare a field it never read or write it back.
      const previous =
        replaces && replaces.companions === undefined && request.companions === undefined
          ? { ...replaces, companions }
          : replaces
      if (
        previous &&
        !sameContents(current, previous) &&
        !sameContents(current, { ...request, companions })
      ) {
        return { newer: current }
      }
      this.db
        .query(
          'UPDATE decks SET name = ?, tile_name = ?, format = ?, cards = ?, updated_at = ? WHERE deck_id = ?',
        )
        .run(
          request.name,
          tileName(request),
          request.format,
          encodeCards(request.mainDeck, request.sideboard, request.commandZone, companions),
          new Date().toISOString(),
          deckId,
        )
      return this.find(playerId, deckId)
    })
  }

  delete(playerId: string, deckId: string): boolean {
    return (
      this.db.query('DELETE FROM decks WHERE deck_id = ? AND player_id = ?').run(deckId, playerId)
        .changes > 0
    )
  }
}

/** A body that does not match the request comes from a page built against an older shape. */
async function readDeckRequest<T extends CreateDeckRequest>(
  ctx: Context,
  schema: ZodType<T>,
): Promise<T> {
  try {
    return await readJson(ctx, schema)
  } catch (cause) {
    if (cause instanceof MalformedBody) {
      throw deckRejected([OUT_OF_DATE_DECK_SAVE])
    }
    throw cause
  }
}

export function deckRoutes(auth: WebAuth, decks: DeckStore): Routes {
  return {
    '/api/decks': {
      GET: (ctx) =>
        json(decks.list(requireOwnedPlayer(auth, ctx, ctx.url.searchParams.get('playerId')))),
      POST: async (ctx) => {
        const request = withDefaults(await readDeckRequest(ctx, CreateDeckRequestInputSchema))
        return json(decks.create(requireOwnedPlayer(auth, ctx, request.playerId), request))
      },
    },
    '/api/decks/:deckId': {
      GET: (ctx) => {
        const deck = decks.find(requirePlayer(auth, ctx).playerId, ctx.params['deckId'] ?? '')
        return deck ? json(deck) : empty(404)
      },
      PUT: async (ctx) => {
        const { replaces, create, ...request }: UpdateDeckRequest = await readDeckRequest(
          ctx,
          UpdateDeckRequestInputSchema,
        )
        const deckId = ctx.params['deckId'] ?? ''
        const deck = decks.update(
          requireOwnedPlayer(auth, ctx, request.playerId),
          deckId,
          withDefaults(request),
          replaces,
          create && z.uuid().safeParse(deckId).success,
        )
        if (deck && 'newer' in deck) {
          return json(deck.newer, 409)
        }
        return deck ? json(deck) : empty(404)
      },
      DELETE: (ctx) =>
        empty(
          decks.delete(requirePlayer(auth, ctx).playerId, ctx.params['deckId'] ?? '') ? 204 : 404,
        ),
    },
  }
}
