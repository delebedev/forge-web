// The browser's health messages, one per outcome of a game. See docs/signals.md.
import { z } from 'zod'

/** Longer times are sent as this: a page can sleep for days. */
export const MAX_HEALTH_MS = 60 * 60 * 1000
export const MAX_HEALTH_TURN = 1000

const ms = z.number().int().min(0).max(MAX_HEALTH_MS)

const page = {
  page_release: z.string().regex(/^[0-9a-f]{7,40}$/),
  browser: z.enum(['Edge', 'Opera', 'Firefox', 'Chrome', 'Safari', 'unknown']),
  browser_version: z.string().regex(/^(\d{1,4}|unknown)$/),
  os: z.enum(['Android', 'iOS', 'macOS', 'Windows', 'ChromeOS', 'Linux', 'unknown']),
  device: z.enum(['desktop', 'mobile']),
  /** `unknown`: the page never reached the table it was opened for. */
  game_type: z.enum(['constructed', 'commander', 'puzzle', 'draft', 'sealed', 'unknown']),
  /**
   * Players in the game, the computer's included, and how many of them are people. A page of an
   * older release, or one that never reached its table, sends neither.
   */
  seats: z.number().int().min(2).max(8).optional(),
  people: z.number().int().min(1).max(8).optional(),
}

/** Every field is a number, a value from a fixed list, or an id of a fixed shape. */
export const GameHealthInputSchema = z.discriminatedUnion('event', [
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
      'deck-rejected',
      'stale-release',
      'unsupported',
    ]),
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
  }),
  z.strictObject({
    event: z.literal('game.ended'),
    ...page,
    turn: z.number().int().min(0).max(MAX_HEALTH_TURN),
    /**
     * The longest wait from the player's answer to the next decision, an automatic crash retry
     * included. A game resumed on a new page counts from the resume. At a table the next decision
     * may be another person's, so there the wait ends with the game's next message.
     */
    max_wait_ms: ms,
  }),
])
export type GameHealthMessage = z.infer<typeof GameHealthInputSchema>
