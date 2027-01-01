// The browser's health messages, one per outcome of a game or a deck import. See docs/signals.md.
import { z } from 'zod'
import { DeviceIdSchema } from './device-id.ts'
import { GATE_ANSWERS, GATES, type GateAnswer } from './feature-gates.ts'
import { TABLE_CLOSE, type TableCloseReason } from './table-wire.ts'

/** Longer times are sent as this: a page can sleep for days. */
export const MAX_HEALTH_MS = 60 * 60 * 1000
export const MAX_HEALTH_TURN = 1000
export const MAX_HEALTH_WAITS = 10_000
/** A wait this long sends `game.slow`. */
export const SLOW_GAME_WAIT_MS = 30_000

/** Reasons a start was turned down. Nothing broke, so such a message names neither browser nor account. */
export const REFUSALS = ['deck-rejected', 'stale-release', 'unsupported'] as const

const ms = z.number().int().min(0).max(MAX_HEALTH_MS)

const browser = {
  page_release: z.string().regex(/^[0-9a-f]{7,40}$/),
  browser: z.enum(['Edge', 'Opera', 'Firefox', 'Chrome', 'Safari', 'unknown']),
  browser_version: z.string().regex(/^(\d{1,4}|unknown)$/),
  os: z.enum(['Android', 'iOS', 'macOS', 'Windows', 'ChromeOS', 'Linux', 'unknown']),
  /** `mobile`: a phone or tablet, from a page of an older release. */
  device: z.enum(['desktop', 'phone', 'tablet', 'mobile']),
}

/**
 * The feature gates of this game that are being rolled out. A tab can outlive a gate, so an unknown
 * one is dropped here and the message is kept.
 */
const gates = z
  .record(z.string(), z.unknown())
  .transform((sent) => {
    const known = Object.entries(sent).filter(
      (entry): entry is [string, GateAnswer] =>
        Object.hasOwn(GATES, entry[0]) && GATE_ANSWERS.some((answer) => answer === entry[1]),
    )
    return known.length ? Object.fromEntries(known) : undefined
  })
  .optional()
  .catch(undefined)

const route = z.enum(['direct', 'forwarded']).optional()

const page = {
  ...browser,
  /** How a guest's page reaches the host's table. Missing on any other page. */
  route,
  /** `unknown`: the page never reached the table it was opened for. */
  game_type: z.enum([
    'constructed',
    'commander',
    'commander-2hg',
    'commander-archenemy',
    'puzzle',
    'draft',
    'sealed',
    'unknown',
  ]),
  /**
   * Players in the game, the computer's included, and how many of them are people. A page of an
   * older release, or one that never reached its table, sends neither.
   */
  seats: z.number().int().min(2).max(8).optional(),
  people: z.number().int().min(1).max(8).optional(),
  gates,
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

/** The stored game. */
const matchId = z
  .string()
  .regex(/^browser-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/)

const waits = z.number().int().min(0).max(MAX_HEALTH_WAITS).optional()
const downloadWait = z.enum(['slow', 'no-data', 'interrupted']).optional()

const nearby = { ...browser, elapsed_ms: ms }

const restoreReason = z.enum([
  'load-failed',
  'not-saved',
  'engine-changed',
  'engine-failed',
  'state-differs',
  'random-differs',
  'ai-search-unrepeatable',
  'replay-timeout',
  'replay-threw',
  'page-left',
  'stopped',
])
export type HostRestoreReason = z.infer<typeof restoreReason>

/** Every field is a number, a value from a fixed list, or an id of a fixed shape. */
export const TableTraceSchema = z.strictObject({
  event: z.literal('table.trace'),
  ...browser,
  game_type: page.game_type,
  game_ref: z
    .string()
    .regex(/^[a-f0-9]{32}$/)
    .optional(),
  page_ref: z.string().uuid(),
  role: z.enum(['solo', 'host', 'guest']),
  /** How this seat entered; independent of its current connection route. */
  play: z.enum(['solo', 'friends', 'nearby', 'unknown']).optional(),
  sample_share: z.number().int().min(1).max(100).optional(),
  seat: z.number().int().min(1).max(8),
  seats: page.seats,
  people: page.people,
  route,
  stage: z.enum([
    'board',
    'interrupted',
    'returned',
    'stall',
    'hidden',
    'ended',
    'left',
    'pagehide',
    'stopped',
    'restore-started',
    'restore-identified',
    'restore-resumed',
    'restore-failed',
    'restore-unfinished',
    'answer-processed',
    'relay-handover',
  ]),
  seq: z.number().int().min(1).max(10000),
  elapsed_ms: ms,
  hidden: z.boolean(),
  was_hidden: z.boolean().optional(),
  turn: z.number().int().min(0).max(MAX_HEALTH_TURN),
  peak_permanents: z.number().int().min(0).max(100000).optional(),
  peak_tokens: z.number().int().min(0).max(100000).optional(),
  max_wait_ms: ms,
  samples: z.number().int().min(0).max(100000),
  frame_delay_ms: ms.optional(),
  recovery_ms: ms.optional(),
  answer_issue: z.enum(['refused', 'unconfirmed']).optional(),
  answer_wait_ms: ms.optional(),
  restore_step: z.enum(['save', 'start', 'replay']).optional(),
  via: z.enum(['reload', 'return']).optional(),
  restore_path: z.enum(['copy', 'replay']).optional(),
  engine_copy: z
    .enum([
      'used',
      'absent',
      'disabled',
      'damaged',
      'other-engine',
      'inputs-differ',
      'after-failure',
      'load-failed',
      'replay-failed',
    ])
    .optional(),
  copy_reason: restoreReason.optional(),
  reason: restoreReason.optional(),
  load_ms: ms.optional(),
  replay_ms: ms.optional(),
  duration_ms: ms.optional(),
  saved_decision_reached: z.boolean().optional(),
  guest_join: z.literal(true).optional(),
  host_restore_ref: z.string().uuid().optional(),
  answer_seat: z.number().int().min(2).max(8).optional(),
  guest_return: z.enum(['same-page', 'fresh-page']).optional(),
  guest_board_ms: ms.optional(),
  working_on: z
    .enum([
      'send',
      'save-image',
      'advice',
      'metadata',
      'memory',
      'random-position',
      'other',
      'none',
    ])
    .optional(),
  waiting_on: z.enum(['engine', 'player', 'opponent']).optional(),
  /** Bit 0 is engine seat 1. Held human guest seats, including eliminated people. */
  expected_guests: z.number().int().min(0).max(254).optional(),
})
export type TableTraceMessage = z.infer<typeof TableTraceSchema>

const gameHealthInputs = z.discriminatedUnion('event', [
  TableTraceSchema,
  z.strictObject({
    event: z.literal('game.catalog-timeout'),
    ...browser,
    role: z.enum(['solo', 'host']),
    lookup_phase: z.enum(['queued', 'started', 'unknown']),
    heartbeat: z.enum(['pending', 'responsive', 'not-started']),
    play: z.enum(['advanced', 'stopped', 'unobserved']),
  }),
  /** The board can be played, once per game; a resumed game sends none. */
  z.strictObject({
    event: z.literal('game.ready'),
    ...page,
    load_ms: ms,
    /**
     * What the load waited for: nothing (`running`: the engine was up), the engine starting from
     * files the browser had (`saved`), or their download first (`downloaded`). Missing when this
     * page runs no engine (a table's guest), the browser does not say, or the page is older.
     */
    engine: z.enum(['running', 'saved', 'downloaded']).optional(),
    download_wait: downloadWait,
    /** Only to count players. The server never logs it. */
    device_id: DeviceIdSchema.optional(),
  }),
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
    download_wait: downloadWait,
    /** An automatic retry carried the game on. */
    saved: z.boolean(),
    /**
     * This tab's first lost game on this release, so that one person retrying counts once. False
     * for a saved or refused game and for `host`. A page of an older release sends none.
     */
    first_in_tab: z.boolean().optional(),
    /** A table's guest may not know it yet. */
    match_id: matchId.optional(),
    /** Whom to write to about it. Left out of a refusal, when the browser cannot keep an id, and by an older page. */
    device_id: DeviceIdSchema.optional(),
  }),
  z.strictObject({
    event: z.literal('game.ended'),
    ...page,
    /**
     * For this player. `conceded`: they gave up, with Concede or with End Match. `unknown`: the last
     * messages of a table's game never came. A page of an older release sends none.
     */
    result: z.enum(['win', 'loss', 'conceded', 'draw', 'unknown']).optional(),
    turn: z.number().int().min(0).max(MAX_HEALTH_TURN),
    /**
     * The longest wait from the player's answer to the next decision, an automatic crash retry
     * included. A game resumed on a new page counts from the resume. At a table the next decision
     * may be another person's, so there the wait ends with the game's next message.
     */
    max_wait_ms: ms,
    /** How many such waits lasted 10, 30 and 60 seconds or more. An older page sends none. */
    waits_10s: waits,
    waits_30s: waits,
    waits_60s: waits,
  }),
  /**
   * A wait (as in `max_wait_ms`) passed 30 seconds, sent while it still lasts, so also for a player
   * who then leaves. Once per game and page.
   */
  z.strictObject({
    event: z.literal('game.slow'),
    ...page,
    turn: z.number().int().min(0).max(MAX_HEALTH_TURN),
    /** The page was in the background during the wait, where a browser may slow or stop the engine. */
    hidden: z.boolean(),
    match_id: matchId.optional(),
  }),
  /**
   * The browser killed the page in the middle of a game, told by the tab when it comes back. Tables
   * and linked positions keep no mark of a running game, so they never send it.
   */
  z.strictObject({ event: z.literal('game.vanished'), ...page }),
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
  /** One side of a two-way scan ended. */
  z.strictObject({
    event: z.literal('nearby.pair'),
    ...nearby,
    role: z.enum(['host', 'guest']),
    purpose: z.enum(['join', 'return']),
    /** This side read the other's whole code. */
    scanned: z.boolean(),
    result: z.enum(['connected', 'camera', 'timeout', 'failed', 'cancelled']),
  }),
  /** A guest's try to move from the forwarded route to a direct one ended. */
  z.strictObject({
    event: z.literal('nearby.upgrade'),
    ...nearby,
    result: z.enum(['direct', 'fallback', 'interrupted']),
  }),
  /** A guest's wait for their seat ended. */
  z
    .strictObject({
      event: z.literal('nearby.seat'),
      ...nearby,
      purpose: z.enum(['join', 'return', 'reconnect']),
      result: z.enum(['seated', 'failed', 'left']),
      reason: z
        .enum([
          ...(Object.keys(TABLE_CLOSE) as TableCloseReason[]).filter((reason) => reason !== 'left'),
          'lost',
          'hostUnavailable',
        ])
        .optional(),
      /** Only with `seated`. */
      route,
      in_game: z.boolean().optional(),
      /** Only with `reconnect`: the route that was lost. */
      previous: route,
    })
    .refine(({ result, reason }) => result === 'failed' || reason === undefined),
  /** This browser cannot run the engine, once per page load. */
  z.strictObject({
    event: z.literal('browser.unsupported'),
    ...browser,
    capability: z.enum(['worker', 'wasm', 'wasm-gc', 'wasm-cast', 'subtle-crypto']),
  }),
])
export const GameHealthInputSchema = gameHealthInputs.refine((message) => {
  if (message.event === 'table.trace') {
    const restoring = message.stage.startsWith('restore-')
    if (
      message.game_ref === undefined &&
      (message.role !== 'host' ||
        !(
          ['restore-started', 'restore-failed', 'restore-unfinished'].includes(message.stage) ||
          (message.stage === 'relay-handover' && message.via !== undefined)
        ))
    ) {
      return false
    }
    if (restoring && message.role !== 'host') {
      return false
    }
    if (
      (message.guest_join && !restoring) ||
      (message.stage === 'answer-processed' &&
        (message.role !== 'host' ||
          message.seat !== 1 ||
          message.answer_seat === undefined ||
          message.duration_ms === undefined)) ||
      (message.stage !== 'answer-processed' && message.answer_seat !== undefined) ||
      (message.guest_return !== undefined && !message.host_restore_ref) ||
      (message.guest_board_ms !== undefined) !== (message.guest_return === 'fresh-page') ||
      (message.host_restore_ref &&
        (message.role !== 'guest' ||
          !message.guest_return ||
          !(message.stage === 'board' || message.stage === 'returned')))
    ) {
      return false
    }
    if (message.role === 'solo') {
      return (
        message.play === 'solo' &&
        message.sample_share !== undefined &&
        message.route === undefined &&
        message.seat === 1 &&
        message.people === 1
      )
    }
    return message.play !== 'solo' && message.sample_share === undefined
  }
  return (
    message.event !== 'game.failed' ||
    message.reason === 'runtime' ||
    !(message.runtime_operation || message.error_class || message.error_message)
  )
})
export type GameHealthMessage = z.infer<typeof GameHealthInputSchema>
