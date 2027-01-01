import { localStore } from '@shared/browser-storage'
import {
  decodeTape,
  encodeTape,
  tapeInputs,
  type EngineCopy,
  type TapeEvent,
} from '@engine/worker/engine-tape'
import { statsId, trackGameResume, type EngineCopyUse } from '@shared/observability/analytics'
import { featureGates } from '@shared/release/feature-gates'
import { deviceClass } from '../worker/browser-runtime'
import type { GreStartConfig } from './start'
import type { SavedMatch } from './saved-match'

/**
 * A copy of the engine is kept beside a saved match, so that a resume loads it and replays only the
 * inputs sent since. It works on the release that made it. The inputs stay the save: whenever a copy
 * is missing or in doubt, the whole match replays as it does without one.
 */
export type SavedCopy = {
  engineBuild: string
  random: number
  /** Both gzipped: the checksum that comes with it refuses bytes that changed on disk. */
  image: Uint8Array
  tape: Uint8Array
}

/**
 * By the game's stable `statsId`: the copy is in progress, unsafe (`over`), or the last one
 * because it was slow (`slow`).
 */
type CopySlot = 'solo' | 'table'
const LEGACY_COPYING_KEY = 'forge:gre:copying'
const copyingKey = (slot: CopySlot) => `${LEGACY_COPYING_KEY}:${slot}`
const over = (game: string) => `over ${game}`
const slow = (game: string) => `slow ${game}`

function marked(slot: CopySlot, value: string): boolean {
  return (
    localStore.getItem(copyingKey(slot)) === value ||
    localStore.getItem(LEGACY_COPYING_KEY) === value
  )
}

/** The page or the engine died while making or loading a copy of this game. */
export const copyCutShort = (game: string | undefined, slot: CopySlot = 'solo') =>
  game !== undefined && marked(slot, game)

function markCopy(game: string, slot: CopySlot) {
  const key = copyingKey(slot)
  const wasSlow = copiesTooSlow(game, slot)
  localStore.setItem(key, game)
  const ended = () => {
    if (localStore.getItem(key) === game) {
      if (wasSlow) {
        localStore.setItem(key, slow(game))
      } else {
        localStore.removeItem(key)
      }
    }
  }
  // A page that is left did not die over the copy.
  globalThis.addEventListener?.('pagehide', ended)
  return ended
}

/** If the tab dies during loading, the next page can replay inputs without trying the image again. */
export async function whileLoadingCopy<T>(game: string, load: () => Promise<T>): Promise<T> {
  const ended = markCopy(game, 'table')
  try {
    return await load()
  } finally {
    globalThis.removeEventListener?.('pagehide', ended)
    ended()
  }
}

/** Why a game got no more copies. `earlier`: something ended them before this page took the game. */
type CopiesEnd =
  | 'page-died'
  | 'engine-stopped'
  | 'too-slow'
  | 'not-kept'
  | 'save-needs-room'
  | 'return-failed'
  | 'earlier'

/** What copying did in one game while this page ran it. */
type CopyTally = {
  game: string
  taken: number
  refused: number
  refusal?: string
  ms: number
  longestMs: number
  longestTurn: number
  /** Copies during which the player sent something, and how long they waited. */
  waits: number
  waitMs: number
  ended?: CopiesEnd
}
let tally: CopyTally | undefined

function tallyOf(game: string): CopyTally {
  if (tally?.game !== game) {
    tally = { game, taken: 0, refused: 0, ms: 0, longestMs: 0, longestTurn: 0, waits: 0, waitMs: 0 }
  }
  return tally
}

/** What `game-complete` says of the copies of this game: nothing when it was never to be copied. */
export const copyFields = (game: string | undefined) =>
  game === undefined || tally?.game !== game
    ? {}
    : {
        copies: tally.taken,
        copies_refused: tally.refused,
        // The engine's own words: where it stood, never a card or a name.
        ...(tally.refusal ? { copy_refusal: tally.refusal.slice(0, 80) } : {}),
        copy_ms: Math.round(tally.ms),
        copy_longest_ms: Math.round(tally.longestMs),
        copy_longest_turn: tally.longestTurn,
        copy_waits: tally.waits,
        copy_wait_ms: Math.round(tally.waitMs),
        ...(tally.ended ? { copies_ended: tally.ended } : {}),
        device_class: deviceClass(),
      }

export const copiesTooSlow = (game: string | undefined, slot: CopySlot = 'solo') =>
  game !== undefined && localStore.getItem(copyingKey(slot)) === slow(game)

/** A copy went wrong. Do not try a stored image, including any image from earlier in the game. */
export const copyLoadBlocked = (game: string | undefined, slot: CopySlot = 'solo') =>
  game !== undefined && (copyCutShort(game, slot) || marked(slot, over(game)))

/** The game may still load a valid image after a slow capture, but cannot make another. */
export const copiesOver = (game: string | undefined, slot: CopySlot = 'solo') =>
  copyLoadBlocked(game, slot) || copiesTooSlow(game, slot)

/** This page goes on with a game that gets no more copies. */
export function countCopiesOver(game: string): void {
  tallyOf(game).ended ??= copyCutShort(game) ? 'page-died' : 'earlier'
}

export function endCopies(game: string, why: CopiesEnd, slot: CopySlot = 'solo'): void {
  tallyOf(game).ended = why
  localStore.setItem(copyingKey(slot), why === 'too-slow' ? slow(game) : over(game))
}

/**
 * Whether to copy this match. A deck check starts the engine before its game exists, so it asks
 * without one: the match then replaces an engine of the other kind.
 */
export function copiesMatch(match?: GreStartConfig): boolean {
  // A table host owns a separate multi-seat journal. Never put it in the solo save.
  if (match?.privateMatch) {
    return false
  }
  const answers = match ? featureGates.forGame(statsId(match)) : featureGates.nextGame()
  return answers.isOn('match_copies_3')
}

/** What an event says of the gate this game started with. */
export const copiesGate = (game: string | undefined) =>
  featureGates.forGame(game).field('match_copies_3')

export const trackResume: typeof trackGameResume = (outcome, context, detail) =>
  trackGameResume(outcome, context, { gate: copiesGate(context.statsId), ...detail })

async function through(
  bytes: Uint8Array,
  stream: CompressionStream | DecompressionStream,
): Promise<Uint8Array<ArrayBuffer>> {
  const body = new Blob([bytes as Uint8Array<ArrayBuffer>]).stream().pipeThrough(stream)
  return new Uint8Array(await new Response(body).arrayBuffer())
}

export async function packCopy(copy: EngineCopy): Promise<SavedCopy> {
  const [image, tape] = await Promise.all(
    [copy.image, encodeTape(copy.tape)].map((bytes) =>
      through(bytes, new CompressionStream('gzip')),
    ),
  )
  return { ...copy, image: image!, tape: tape! }
}

/** The copy, or why it is not one of this very match on its own engine. */
export async function unpackCopy(
  copy: SavedCopy,
  saved: Pick<SavedMatch, 'inputs'> & { config: Pick<GreStartConfig, 'engineBuild'> },
): Promise<EngineCopy | EngineCopyUse> {
  if (copy.engineBuild !== saved.config.engineBuild) {
    return 'other-engine'
  }
  let image: Uint8Array
  let tape: TapeEvent[]
  try {
    image = await through(copy.image, new DecompressionStream('gzip'))
    tape = decodeTape(await through(copy.tape, new DecompressionStream('gzip')))
  } catch {
    return 'damaged'
  }
  const inputs = tapeInputs(tape)
  const begins =
    inputs.length <= saved.inputs.length &&
    inputs.every((bytes, index) => {
      const other = saved.inputs[index]!
      return bytes.length === other.length && bytes.every((byte, at) => byte === other[at])
    })
  return begins ? { ...copy, image, tape } : 'inputs-differ'
}

/** How long nothing may move before a copy: an engine still at work cannot be copied, or not exactly. */
const CALM_MS = 300

/** A copy that stops the engine for longer is the last of its game: the player waits for each one. */
const SLOW_MS = 3_000

/** Takes a copy while the player thinks: at the first decision of each turn that leaves the time. */
export class MatchCopier {
  private readonly take: (begins: () => void) => Promise<EngineCopy | { refused: string }>
  private readonly keep: (copy: EngineCopy) => Promise<void>
  private readonly game: string
  private readonly slot: CopySlot
  private timer: ReturnType<typeof setTimeout> | undefined
  private deciding: boolean
  private turn: number
  private copiedTurn = -1
  private copying = false
  /** The player's first message while the engine stands still. */
  private sentAt: number | undefined
  private stopped = false

  constructor(
    game: string,
    /** Calls `begins` when the engine's turn comes, if the copy first waits behind other work. */
    take: (begins: () => void) => Promise<EngineCopy | { refused: string }>,
    /** Rejects when copies cannot be kept: the copier then stops. */
    keep: (copy: EngineCopy) => Promise<void>,
    /** Where a match that was rebuilt stands. */
    {
      deciding = false,
      turn = 0,
      slot = 'solo',
    }: {
      deciding?: boolean
      turn?: number
      slot?: CopySlot
    } = {},
  ) {
    this.game = game
    this.slot = slot
    this.take = take
    this.keep = keep
    this.deciding = deciding
    this.turn = turn
    tallyOf(game)
    this.wait()
  }

  received(turn: number, decision: boolean): void {
    this.turn = turn
    this.deciding ||= decision
    this.wait()
  }

  sent(): void {
    this.deciding = false
    if (this.copying) {
      this.sentAt ??= performance.now()
    }
    clearTimeout(this.timer)
  }

  stop(): void {
    this.stopped = true
    clearTimeout(this.timer)
  }

  private wait(): void {
    clearTimeout(this.timer)
    if (this.deciding && !this.stopped && !this.copying && this.turn !== this.copiedTurn) {
      this.timer = setTimeout(() => void this.copy(), CALM_MS)
    }
  }

  private async copy(): Promise<void> {
    this.copying = true
    this.sentAt = undefined
    const turn = this.turn
    const ended = markCopy(this.game, this.slot)
    let taken = false
    const count = tallyOf(this.game)
    let startedAt = performance.now()
    try {
      const copy = await this.take(() => (startedAt = performance.now()))
      taken = true
      const endedAt = performance.now()
      const ms = endedAt - startedAt
      count.ms += ms
      if (ms > count.longestMs) {
        count.longestMs = ms
        count.longestTurn = turn
      }
      if (this.sentAt !== undefined) {
        count.waits++
        count.waitMs += endedAt - Math.max(this.sentAt, startedAt)
      }
      if ('refused' in copy) {
        count.refused++
        count.refusal = copy.refused
      } else {
        count.taken++
      }
      // Remember whether this result still belongs to the match before stopping future captures.
      const keep = 'image' in copy && !this.stopped
      if (ms > SLOW_MS && !this.stopped) {
        this.stop()
        endCopies(this.game, 'too-slow', this.slot)
      }
      if (keep) {
        await this.keep(copy)
        this.copiedTurn = turn
      }
      ended()
    } catch {
      // The engine stopped, which its owner handles and the mark tells the next page, or the browser
      // cannot pack or store a copy. No later engine of this match is copied either way.
      this.stop()
      if (taken) {
        endCopies(this.game, 'not-kept', this.slot)
      } else {
        count.ended ??= 'engine-stopped'
      }
    } finally {
      globalThis.removeEventListener?.('pagehide', ended)
      this.copying = false
    }
  }
}
