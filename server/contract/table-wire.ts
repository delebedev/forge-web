/**
 * The wire contract of a private table for two to four people: what the relay holds and says, what a
 * page asks of it, and what the host's and a guest's page say to each other through it.
 *
 * The relay owns the lobby. After every change it sends each person the whole table, so a page never
 * keeps its own copy of who sits where. The game itself runs in the host's browser. Seats are table
 * places 1 to 4 and never move. Players are the game's own numbers 1 to n: `player` on a seat ties
 * the two together while a game runs.
 */
import { z } from 'zod'

export const TABLE_VERSION = 1
export const TABLE_SEATS = 4
/** How long a table waits for its host's browser, which runs the game, before it closes. */
export const HOST_GRACE_MS = 60_000
/** The same before and between games, when nobody is kept from playing: a host may leave the page to send the invite. */
export const LOBBY_GRACE_MS = 600_000

export const TableFormatSchema = z.enum([
  'commander',
  'commander-2hg',
  'commander-archenemy',
  'constructed',
  'draft',
])
export type TableFormat = z.infer<typeof TableFormatSchema>

export function deckFormatFor(format: TableFormat) {
  return teamTable(format) ? 'commander' : format
}

export function teamTable(format: TableFormat): format is 'commander-2hg' | 'commander-archenemy' {
  return format === 'commander-2hg' || format === 'commander-archenemy'
}

export function archenemySeat(format: TableFormat, seat: number): boolean {
  return format === 'commander-archenemy' && seat === TABLE_SEATS
}

export function seatsFor(format: TableFormat): number {
  return deckFormatFor(format) === 'commander' ? TABLE_SEATS : 2
}

export const TableNameSchema = z.string().trim().min(1).max(24)
/** What a computer player is called: "Krenko - Goblin Swarm" plays as Krenko. The relay keeps it unique. */
export function computerName(deck: string): string {
  return deck.split(' - ')[0]!.trim().slice(0, TableNameSchema.maxLength!).trimEnd() || 'Computer'
}
export const TableDeckSchema = z.object({
  name: z.string().min(1).max(180),
  list: z.string().min(1).max(100_000),
})
export type TableDeck = z.infer<typeof TableDeckSchema>

const Seat = z.number().int().min(1).max(TABLE_SEATS)
const Game = z.number().int().positive().max(0xffffffff)

/** `POST /api/friends/tables`. 201 and 409 (this browser already hosts a table) answer with a code. */
export const CreateTableSchema = z.object({ format: TableFormatSchema, name: TableNameSchema })
export type CreateTable = z.infer<typeof CreateTableSchema>
export const TableCodeSchema = z.object({ code: z.string().regex(/^[0-9a-f]{32}$/) })
export type TableCode = z.infer<typeof TableCodeSchema>

/**
 * `/api/friends/socket/table/<code>?v=1&page=<id>&as=<n>&game=<n>`
 *
 * `page` names this page load, so a page that lost its connection can take its own seat back at once.
 * `as` tells people apart who share one browser. `game` is the game this page is still running, sent
 * by a host only.
 */
export const TABLE_SOCKET = '/api/friends/socket/table/'
/** What kind of device a page runs on, for the relay's log only. `unknown` is a page that did not say. */
export const DeviceSchema = z.enum(['phone', 'tablet', 'desktop', 'unknown']).catch('unknown')
export type Device = z.infer<typeof DeviceSchema>
export const RelayPageSchema = z.string().regex(/^[0-9a-f]{16}$/)
export const TableSocketQuerySchema = z.object({
  v: z.coerce.number().int(),
  page: RelayPageSchema,
  as: z.coerce.number().int().min(1).max(9).default(1),
  game: z.coerce.number().int().min(0).default(0),
  device: DeviceSchema,
})

/**
 * Why the relay closed a connection. A close with any other code is a lost connection, and the page
 * connects again with the same `page`.
 */
export const TABLE_CLOSE = {
  /** The host closed the table, or did not come back in time. */
  hostLeft: 4001,
  /** No table has this code: it closed, or never existed. */
  gone: 4002,
  /** The server is restarting and does not keep this table. A table it keeps closes with 1012. */
  restart: 4003,
  /** Every seat is taken, closed or played by the computer. */
  full: 4004,
  /** A game is running, and this person holds no seat in it. */
  started: 4005,
  /** The host took this person off the table. */
  removed: 4006,
  /** This person opened the table on another page, which holds the seat now. */
  elsewhere: 4007,
  /** This is the host's table, and it is open on another page of theirs. */
  hosting: 4008,
  /** This person left the table. */
  left: 4009,
  /** The page and the relay do not speak the same version, or the page sent something unreadable. */
  protocol: 4010,
} as const
export type TableCloseReason = keyof typeof TABLE_CLOSE

export function tableCloseReason(code: number): TableCloseReason | undefined {
  return (Object.keys(TABLE_CLOSE) as TableCloseReason[]).find((why) => TABLE_CLOSE[why] === code)
}

export const TableSeatSchema = z.object({
  seat: Seat,
  kind: z.enum(['open', 'closed', 'computer', 'person']),
  /** Unique at the table. A computer is named after its deck. Null for a seat nobody plays in. */
  name: z.string().nullable(),
  host: z.boolean(),
  /** The chosen deck's name. Nobody but the host's page ever gets a list, and only in `deal`. */
  deck: z.string().nullable(),
  /** People say so themselves. The host and the computer are ready once they have a deck. */
  ready: z.boolean(),
  connected: z.boolean(),
  /** Counts this person's connections. After a new number packets may be missing: the host joins them afresh. */
  link: z.number().int().min(0),
  /** Left for good or was removed during this game. The seat opens when the game ends. */
  left: z.boolean(),
  /** The number of this seat's player in the running game. */
  player: Seat.nullable(),
})
export type TableSeat = z.infer<typeof TableSeatSchema>

/** How the last game ended, shown in the lobby. Names, because a seat may have changed hands since. */
export const LastGameSchema = z.discriminatedUnion('how', [
  z.object({ how: z.literal('won'), game: Game, name: z.string() }),
  z.object({ how: z.literal('draw'), game: Game }),
  /** The last person was out while several computers were left: the game ends there. */
  z.object({ how: z.literal('computers'), game: Game }),
  /** The host ended it early. */
  z.object({ how: z.literal('stopped'), game: Game }),
  /** The host's page reloaded, and the game went with it. */
  z.object({ how: z.literal('host-reloaded'), game: Game }),
  /**
   * It never began, or with `begun` its engine broke while people played. `refused` is the deck the
   * engine did not take and who brought it, if that was why.
   */
  z.object({
    how: z.literal('failed'),
    game: Game,
    begun: z.literal(true).optional(),
    refused: z.object({ name: z.string(), deck: z.string() }).nullable(),
  }),
])
export type LastGame = z.infer<typeof LastGameSchema>

const GroupStart = z.string().regex(/^[0-9a-f]{32}$/)

export const TableStateSchema = z.object({
  format: TableFormatSchema,
  stage: z.enum(['lobby', 'starting', 'playing']),
  /** Games started here so far, so also the number of the running one. */
  game: z.number().int().min(0),
  /** The seat of the person this copy was sent to. */
  you: Seat,
  seats: z.array(TableSeatSchema).length(TABLE_SEATS),
  last: LastGameSchema.nullable(),
  /** How long the table waits for its host after a drop: longer in the lobby and after a restart. An older relay leaves it out. */
  hostGraceMs: z.number().int().positive().optional(),
  /** Present in a Commander lobby that can deal around open seats. Changes with the lobby. */
  groupStart: GroupStart.optional(),
  /** The host tried to start from an older lobby view and received the current one. */
  startChanged: z.literal(true).optional(),
})
export type TableState = z.infer<typeof TableStateSchema>

/** Relay to page, as text. */
export const TableEventSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('table'), table: TableStateSchema }),
  /** To the host only, right after the table turns `starting`: the lists in player order. */
  z.object({
    type: z.literal('deal'),
    /** Rebuild this game from the host's save before admitting returning seats. */
    resume: z.literal(true).optional(),
    game: Game,
    format: TableFormatSchema,
    players: z
      .array(z.object({ seat: Seat, person: z.boolean(), deck: TableDeckSchema }))
      .min(2)
      .max(TABLE_SEATS),
  }),
])
export type TableEvent = z.infer<typeof TableEventSchema>

/**
 * Page to relay, as text. The relay ignores a command that no longer fits the stage or the seat: the
 * page acted on an older table and gets the current one. Only an unreadable command closes the
 * connection.
 */
export const TableCommandSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('name'), name: TableNameSchema }),
  /** In the lobby. A new deck takes back a guest's `ready`. */
  z.object({ type: z.literal('deck'), deck: TableDeckSchema.nullable() }),
  z.object({ type: z.literal('ready'), ready: z.boolean() }),
  /** For good. In a game the host's page concedes for this player. A host leaves with `close`. */
  z.object({ type: z.literal('leave') }),

  // The rest is the host's alone.
  /** In the lobby, for a seat without a person. */
  z.object({ type: z.literal('seat'), seat: Seat, to: z.enum(['open', 'closed']) }),
  z.object({ type: z.literal('computer'), seat: Seat, deck: TableDeckSchema }),
  /** In the lobby anyone, in a game only someone who is not connected. */
  z.object({ type: z.literal('remove'), seat: Seat }),
  /** Echo the displayed lobby's groupStart to keep open Commander seats for the next game. */
  z.object({ type: z.literal('start'), groupStart: GroupStart.optional() }),
  z.object({ type: z.literal('started'), game: Game }),
  /** The host's engine cannot start the game, or not go on with it. `player` is whose deck it refused. */
  z.object({ type: z.literal('failed'), game: Game, player: Seat.nullable() }),
  /** `winner` is a team ID at team tables, otherwise a player number, `computers` once no person is left in the game, or null for a draw. */
  z.object({
    type: z.literal('finished'),
    game: Game,
    winner: Seat.or(z.literal('computers')).nullable(),
  }),
  z.object({ type: z.literal('stop'), game: Game }),
  z.object({ type: z.literal('close') }),
])
export type TableCommand = z.infer<typeof TableCommandSchema>

export type StartProblem =
  { why: 'few' } | { why: 'open' | 'deck' | 'ready' | 'away'; seat: number }

export function playingSeats<T extends Pick<TableSeat, 'kind'>>(seats: readonly T[]): T[] {
  return seats.filter(({ kind }) => kind === 'person' || kind === 'computer')
}

/** What still keeps the host from starting, in the order to mention it, or null. */
export function startProblem(
  seats: readonly TableSeat[],
  allowEmptySeats = false,
): StartProblem | null {
  const playing = playingSeats(seats)
  const open = allowEmptySeats ? undefined : seats.find(({ kind }) => kind === 'open')
  if (open) {
    return { why: 'open', seat: open.seat }
  }
  if (playing.length < 2) {
    return { why: 'few' }
  }
  for (const [why, holds] of [
    ['away', (seat: TableSeat) => seat.kind === 'person' && !seat.connected],
    ['deck', (seat: TableSeat) => seat.deck === null],
    ['ready', (seat: TableSeat) => !seat.ready],
  ] as const) {
    const found = playing.find(holds)
    if (found) {
      return { why, seat: found.seat }
    }
  }
  return null
}

/**
 * Binary packets between the host's page and a guest's: a seat byte, a kind byte, the body.
 *
 * The host writes the seat a packet goes to. The relay delivers it to that seat alone and drops it if
 * nobody is connected there. Whatever a guest writes in the seat byte, the relay sends the packet to
 * the host with the guest's own seat in it. The relay reads nothing after the seat byte.
 */
export const TABLE_PACKET_HEADER = 2
export const TABLE_CONTROL = 0
/** A game frame: the big-endian 32-bit game number, then the unmodified GRE envelope. */
export const TABLE_FRAME = 1
export const TABLE_FRAME_HEADER = TABLE_PACKET_HEADER + 4
/** A guest answer requesting a receipt: game number, receipt number, unchanged GRE bytes. */
export const TABLE_ANSWER = 2
export const TABLE_ANSWER_HEADER = TABLE_FRAME_HEADER + 4

/** The JSON body of a control packet. */
export const TablePeerSchema = z.discriminatedUnion('kind', [
  /** Guest to host in the lobby: check a pasted list with the host's engine. */
  z.object({
    kind: z.literal('check'),
    id: Game,
    text: z.string().max(100_000),
    importing: z.boolean(),
  }),
  z.object({ kind: z.literal('checked'), id: Game, result: z.unknown() }),
  /** Host to guest: the engine has a place for you, connect to the match as this player. */
  z.object({
    kind: z.literal('play'),
    game: Game,
    player: Seat,
    format: TableFormatSchema,
    matchId: z.string().min(1).max(120),
    receipts: z.literal(true).optional(),
    /** Diagnostic only. It grants no access and has no effect on the board. */
    hostRestoreRef: z.string().uuid().optional(),
  }),
  z.object({ kind: z.literal('receipt'), game: Game, answer: Game }),
  /** Guest to host: card details for these ids. */
  z.object({ kind: z.literal('catalog'), id: Game, ids: z.array(Game).max(80) }),
  z.object({
    kind: z.literal('cards'),
    id: Game,
    cards: z.record(z.string(), z.unknown()),
    unavailable: z.literal(true).optional(),
  }),
])
export type TablePeer = z.infer<typeof TablePeerSchema>
