import type { EngineCall } from './wasm-worker/engine-module'

/**
 * The engine worker's commands. The page posts `{ type, id, ...message }`; the worker runs each
 * command below on the engine module, one at a time, and replies with its answer. `initialize`
 * is the worker's own: it loads the module and installs the catalog.
 */
export type EngineCommandMessages = {
  initialize: {
    release: unknown
    generation: number
    protocol: number
    /**
     * How long the worker gives the verified module to compile and instantiate. Optional within
     * protocol 3: a page from before it sends none, and the worker uses ENGINE_RUNTIME's.
     */
    moduleCompileLimitMs?: number
    /** A host capable of limiting printing metadata to each guest's cards. */
    scopedGuestPrintings?: true
    /**
     * The page will use `save-image` or `load-image`. It costs the start some time and memory, so other pages leave
     * it out. A worker that can answers `images-ready`; an earlier release's stays silent and is never asked for one.
     */
    images?: true
  }
  start: {
    deck1: string
    deck2: string
    additionalAiDecks?: string[]
    seed?: number
    matchId?: string
    gameType?: string
    /** Seats 1 and 2 are people; a page from before `people` sends it. */
    humanVsHuman?: boolean
    /** The seats people play, always with seat 1; AI plays the rest. */
    people?: number[]
    puzzleId?: string
    puzzleText?: string
    /** Whole seconds; absent keeps Forge's default. */
    aiTimeoutSeconds?: number
    /**
     * A replay's recorded AI cuts (`ai-cut` events): the AI is cut there, not by the clock, until
     * `live-ai-clock`. Absent for a new match, whose cuts the engine reports.
     */
    aiCuts?: number[]
  }
  send: { payload: Uint8Array; seat: number; silent?: true }
  'live-ai-clock': Record<string, never>
  'random-position': Record<string, never>
  /** Without a seat, from a page that knows one guest, it is seat 2. */
  'detach-guest': { seat?: number }
  metadata: { ids: number[] }
  decklist: { text: string; gameType?: string; import: boolean }
  'validate-puzzle': { text: string }
  advice: { seat?: number }
  draft: { request: Record<string, unknown> }
  'draft-pod': { request: Record<string, unknown> }
  'draft-complete': { request: Record<string, unknown> }
  sealed: { request: Record<string, unknown> }
  memory: Record<string, never>
  /**
   * Copies the whole engine, the parked match included, as `{ image }`; `{ refused }` says why it could not, and the
   * match goes on either way. Send it while the engine waits for a player.
   */
  'save-image': Record<string, never>
  /**
   * Goes on from a copy of the same release's engine, in place of `start`. The engine sends nothing by itself: the
   * page handshakes again for the board. `aiCuts` are the match's recorded AI cuts when the inputs sent after the
   * copy follow; see `live-ai-clock`.
   */
  'load-image': { image: Uint8Array; matchId: string; aiCuts?: number[] }
  close: Record<string, never>
}

export type EngineCommandType = keyof EngineCommandMessages

/** The commands that are one call of the module; the others are the worker's own. */
export type ModuleCommandType = Exclude<
  EngineCommandType,
  'initialize' | 'save-image' | 'load-image'
>

/**
 * The page-worker message format. A page loaded before a release keeps its code but fetches the
 * new release's worker, which refuses a page of another format instead of misreading it. Protocol 3
 * carries the seat on match frames and sends.
 *
 * It also works the other way: a newer page starts an earlier release's worker for a game saved on
 * it. So a page that needs something earlier workers lack needs a new number too.
 *
 * The refusal is the `initialize` reply with `stalePage: true` and {@link STALE_PAGE_REFUSAL} as its
 * error. Every later worker keeps both: the page reloads on the flag, and a page from before the
 * flag shows the text as it is.
 */
export const WORKER_PROTOCOL = 3

/** The worker's answer to a page of another protocol; such a page shows it as the failure. */
export const STALE_PAGE_REFUSAL =
  'Forge Web was updated since this page opened. Reload the page to play.'

/**
 * How the worker runs a command: the module export and its arguments, and how the module's
 * answer reads. Every export answers a string, `""` for a failure it has reported as `error`:
 * `json` parses the rest, `ok` needs it non-empty. `failure` is the error when the module
 * reported none.
 */
export type EngineCommand<M> = {
  call: (message: M) => EngineCall
  /** `text`: the answer as the engine gave it. */
  answer: 'json' | 'ok' | 'text'
  failure?: string
}

const int8 = (bytes: Uint8Array) => new Int8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength)

export const ENGINE_COMMANDS: {
  [K in ModuleCommandType]: EngineCommand<EngineCommandMessages[K]>
} = {
  start: {
    call: (m) => [
      'start',
      m.deck1,
      m.deck2,
      m.seed ?? 42,
      m.matchId ?? '',
      m.gameType ?? 'constructed',
      m.puzzleId ?? '',
      m.puzzleText ?? '',
      // 0 keeps Forge's default.
      m.aiTimeoutSeconds ?? 0,
      (m.people ?? (m.humanVsHuman ? [1, 2] : [1])).join(','),
      m.aiCuts != null,
      m.aiCuts?.join(',') ?? '',
      JSON.stringify(m.additionalAiDecks ?? []),
    ],
    answer: 'json',
    failure: 'Match launch failed; see engine error',
  },
  // The module copies an Int8Array in bulk and any other typed array one element at a time.
  send: {
    call: (m) =>
      m.silent ? ['receiveSilently', int8(m.payload)] : ['receive', int8(m.payload), m.seat],
    // Where the match's random stream stood when the message arrived; see `random-position`.
    answer: 'text',
    failure: 'Game action failed',
  },
  'live-ai-clock': { call: () => ['liveAiClock'], answer: 'text' },
  'random-position': { call: () => ['randomPosition'], answer: 'text' },
  'detach-guest': { call: (m) => ['detachSeat', m.seat ?? 2], answer: 'ok' },
  metadata: { call: (m) => ['metadata', m.ids.join(',')], answer: 'json' },
  decklist: {
    call: (m) => ['decklist', m.text, m.gameType ?? '', m.import === true],
    answer: 'json',
    failure: 'Decklist check failed; see engine error',
  },
  'validate-puzzle': { call: (m) => ['validatePuzzle', m.text], answer: 'json' },
  advice: { call: (m) => ['advice', m.seat ?? 1], answer: 'json' },
  draft: {
    call: (m) => ['draft', JSON.stringify(m.request)],
    answer: 'json',
    failure: 'Limited request failed; see engine error',
  },
  'draft-pod': {
    call: (m) => ['draftPod', JSON.stringify(m.request)],
    answer: 'json',
    failure: 'Shared draft request failed',
  },
  'draft-complete': {
    call: (m) => ['draftComplete', JSON.stringify(m.request)],
    answer: 'json',
    failure: 'Limited request failed; see engine error',
  },
  sealed: {
    call: (m) => ['sealed', JSON.stringify(m.request)],
    answer: 'json',
    failure: 'Limited request failed; see engine error',
  },
  memory: { call: () => ['memory'], answer: 'json' },
  close: {
    call: () => ['close'],
    answer: 'ok',
    failure: 'Match close failed; see engine error',
  },
}
