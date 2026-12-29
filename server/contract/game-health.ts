// The browser's health messages, one per outcome of a solo game. See docs/signals.md.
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
  game_type: z.enum(['constructed', 'commander', 'puzzle', 'draft', 'sealed']),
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
      'deck-rejected',
      'stale-release',
      'unsupported',
    ]),
    /** An automatic retry carried the game on. */
    saved: z.boolean(),
    match_id: z
      .string()
      .regex(/^browser-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/),
  }),
  z.strictObject({
    event: z.literal('game.ended'),
    ...page,
    turn: z.number().int().min(0).max(MAX_HEALTH_TURN),
    /**
     * The longest wait from the player's answer to the next decision, an automatic crash retry
     * included. A game resumed on a new page counts from the resume.
     */
    max_wait_ms: ms,
  }),
])
export type GameHealthMessage = z.infer<typeof GameHealthInputSchema>
