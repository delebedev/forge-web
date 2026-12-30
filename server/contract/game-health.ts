// The browser's health messages, one per outcome of a game or a deck import. See docs/signals.md.
import { z } from 'zod'
import { DeviceIdSchema } from './device-id.ts'

/** Longer times are sent as this: a page can sleep for days. */
export const MAX_HEALTH_MS = 60 * 60 * 1000
export const MAX_HEALTH_TURN = 1000

/** Reasons a start was turned down. Nothing broke, so such a message names neither browser nor account. */
export const REFUSALS = ['deck-rejected', 'stale-release', 'unsupported'] as const

const ms = z.number().int().min(0).max(MAX_HEALTH_MS)

const browser = {
  page_release: z.string().regex(/^[0-9a-f]{7,40}$/),
  browser: z.enum(['Edge', 'Opera', 'Firefox', 'Chrome', 'Safari', 'unknown']),
  browser_version: z.string().regex(/^(\d{1,4}|unknown)$/),
  os: z.enum(['Android', 'iOS', 'macOS', 'Windows', 'ChromeOS', 'Linux', 'unknown']),
  device: z.enum(['desktop', 'mobile']),
}

const page = {
  ...browser,
  /** `unknown`: the page never reached the table it was opened for. */
  game_type: z.enum(['constructed', 'commander', 'puzzle', 'draft', 'sealed', 'unknown']),
  /**
   * Players in the game, the computer's included, and how many of them are people. A page of an
   * older release, or one that never reached its table, sends neither.
   */
  seats: z.number().int().min(2).max(8).optional(),
  people: z.number().int().min(1).max(8).optional(),
}

/** The server accepts only fixed exception labels, not runtime-provided text. */
export const RuntimeHealthDetailSchema = z
  .object({
    runtime_operation: z.enum([
      'initialize',
      'start',
      'close',
      'send',
      'match',
      'detach-guest',
      'other',
    ]),
    error_class: z.enum([
      'RuntimeError',
      'InternalError',
      'RangeError',
      'TypeError',
      'CompileError',
      'LinkError',
      'IllegalStateException',
      'IllegalArgumentException',
      'IllegalMonitorStateException',
      'NullPointerException',
      'IndexOutOfBoundsException',
      'UnsupportedOperationException',
      'StackOverflowError',
      'OutOfMemoryError',
    ]),
    error_message: z.enum([
      'null pointer dereference',
      'access to a null reference',
      'dereferencing null pointer',
      'dereferencing a null pointer',
      'unreachable executed',
      'unreachable',
      'ref.cast failed',
      'illegal cast',
      'too much recursion',
      'Maximum call stack size exceeded',
      'A match is already running',
    ]),
  })
  .partial()
export type RuntimeHealthDetail = z.infer<typeof RuntimeHealthDetailSchema>

/** Every field is a number, a value from a fixed list, or an id of a fixed shape. */
const gameHealthInputs = z.discriminatedUnion('event', [
  /** The board can be played, once per game; a resumed game sends none. */
  z.strictObject({ event: z.literal('game.ready'), ...page, load_ms: ms }),
  z.strictObject({
    event: z.literal('game.failed'),
    ...page,
    /** `start`: the board was never ready. `play`: a running game stopped. */
    phase: z.enum(['start', 'play']),
    reason: z.enum([
      'asset',
      'heartbeat',
      'progress',
      'catalog',
      'runtime',
      'worker',
      /** At a table: the page that ran the game broke, reloaded or did not come back. */
      'host',
      /** At a table: this page could not reach it, or lost it for good. */
      'connection',
      ...REFUSALS,
    ]),
    ...RuntimeHealthDetailSchema.shape,
    /** An automatic retry carried the game on. */
    saved: z.boolean(),
    /**
     * This tab's first lost game on this release, so that one person retrying counts once. False
     * for a saved or refused game and for `host`. A page of an older release sends none.
     */
    first_in_tab: z.boolean().optional(),
    /** The stored game. A table's guest may not know it yet. */
    match_id: z
      .string()
      .regex(/^browser-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/)
      .optional(),
    /** Whom to write to about it. Left out of a refusal, when the browser cannot keep an id, and by an older page. */
    device_id: DeviceIdSchema.optional(),
  }),
  z.strictObject({
    event: z.literal('game.ended'),
    ...page,
    /**
     * For this player. `conceded`: they gave up. `unknown`: the last messages of a table's game never
     * came. A page of an older release sends none.
     */
    result: z.enum(['win', 'loss', 'conceded', 'draw', 'unknown']).optional(),
    turn: z.number().int().min(0).max(MAX_HEALTH_TURN),
    /**
     * The longest wait from the player's answer to the next decision, an automatic crash retry
     * included. A game resumed on a new page counts from the resume. At a table the next decision
     * may be another person's, so there the wait ends with the game's next message.
     */
    max_wait_ms: ms,
  }),
  /** What came of a deck list pasted into the import box, each result once per page load. */
  z.strictObject({
    event: z.literal('deck.import'),
    ...browser,
    /** `refused`: the list was at fault. `broke`: we were. `link`: no list at all. */
    result: z.enum(['opened', 'refused', 'broke', 'link']),
    /** Only with `broke`. */
    reason: z
      .enum([
        'catalog_load_failed',
        'checker_failed',
        'checker_invalid_reply',
        'card_details_missing',
        'exception',
      ])
      .optional(),
  }),
  /** This browser cannot run the engine, once per page load. */
  z.strictObject({
    event: z.literal('browser.unsupported'),
    ...browser,
    capability: z.enum(['worker', 'wasm', 'wasm-gc', 'wasm-cast', 'subtle-crypto']),
  }),
])
export const GameHealthInputSchema = gameHealthInputs.refine(
  (message) =>
    message.event !== 'game.failed' ||
    message.reason === 'runtime' ||
    !(message.runtime_operation || message.error_class || message.error_message),
)
export type GameHealthMessage = z.infer<typeof GameHealthInputSchema>
