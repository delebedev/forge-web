import { applyGsm, EMPTY_GAME_STATE, type GameState } from '@engine/state/gre-accumulator'
import { decodeMessage } from '@engine/wire/gre-proto'
import {
  BrowserEngineFailure,
  engineWanted,
  type BrowserEngine,
} from '@engine/worker/browser-engine'
import { fingerprintState, greInput } from '@engine/worker/browser-match-recovery'
import type { TapeEvent } from '@engine/worker/engine-tape'
import { FrameChain, frameDigest } from '@engine/worker/frame-chain'
import { trackCopyCheck, type CopyCheck } from '@shared/observability/copy-check-analytics'
import { deviceClass } from '../worker/browser-runtime'
import { browserContext } from './browser-context'
import { unpackCopy, type SavedCopy } from './match-copies'
import { gameSize, type GreStartConfig } from './start'

/**
 * Whether a copy of the engine carries its game on. Once the game is over and nobody plays, the last
 * copy opens in a second worker, takes the inputs that came after it, and must end as the game did.
 * It never touches the finished game, and the player never hears of it.
 */

/** Time for a player who goes straight on to the next game. */
const REST_MS = 3_000
const LIMIT_MS = 60_000

type Stand = Awaited<ReturnType<BrowserEngine['stand']>>
type Check = {
  config: GreStartConfig
  matchId: string
  /** Read and deleted with the save. */
  copy: Promise<SavedCopy | null>
  end: Promise<Stand>
  /** Null when unknown: the computer may then play on where its time had run out. */
  aiCuts: number[] | null
  /** A new engine of the release that played the game. */
  open: () => Pick<
    BrowserEngine,
    'restoreMatch' | 'sendAndWait' | 'stand' | 'liveAiClock' | 'dispose'
  >
}

let running: AbortController | null = null

/** A game starts: the check ends at once, as it does when any other engine is asked for something. */
export function stopCopyCheck(why: string): void {
  running?.abort(why)
  running = null
}

/** This page may not hold a second engine for a while. */
function unfit(): string | null {
  const memory = (globalThis.navigator as { deviceMemory?: number } | undefined)?.deviceMemory
  return deviceClass() !== 'desktop'
    ? 'device'
    : memory !== undefined && memory < 8
      ? 'memory'
      : globalThis.document?.hidden
        ? 'hidden'
        : null
}

export async function checkLastCopy(check: Check, restMs = REST_MS): Promise<void> {
  stopCopyCheck('next-game')
  const stop = (running = new AbortController())
  const hidden = () => document.hidden && stop.abort('hidden')
  const left = () => stop.abort('page-left')
  globalThis.document?.addEventListener('visibilitychange', hidden)
  globalThis.addEventListener?.('pagehide', left)
  let own: ReturnType<Check['open']> | undefined
  const open = () => (own = check.open())
  const wanted = (engine: unknown) => engine !== own && stop.abort('next-game')
  engineWanted.add(wanted)
  const limit = setTimeout(() => stop.abort('timeout'), restMs + LIMIT_MS)
  const found: Partial<CopyCheck> = {}
  const tell = (result: Pick<CopyCheck, 'outcome' | 'part' | 'reason'>) => {
    const context = browserContext(check.config)
    if (context) {
      trackCopyCheck(context, { ...found, ...result, tableSize: gameSize(check.config).seats })
    }
  }
  // Before anything else: a stop must report while the page can still send.
  const stopped = new Promise<null>((resolve) =>
    stop.signal.addEventListener('abort', () => {
      const reason = String(stop.signal.reason)
      tell({ outcome: reason === 'timeout' ? 'failed' : 'skipped', reason })
      resolve(null)
    }),
  )
  try {
    const result = await Promise.race([
      stopped,
      compare({ ...check, open }, found, stop.signal, restMs),
    ])
    if (result) {
      tell(result)
    }
  } catch (error) {
    // Kinds only: an engine's own words may name a card.
    tell({
      outcome: 'failed',
      reason:
        error instanceof BrowserEngineFailure
          ? `${error.diagnostic.operation}:${error.diagnostic.kind}`
          : error instanceof Error
            ? error.name
            : 'unknown',
    })
  } finally {
    clearTimeout(limit)
    engineWanted.delete(wanted)
    globalThis.document?.removeEventListener('visibilitychange', hidden)
    globalThis.removeEventListener?.('pagehide', left)
    if (running === stop) {
      running = null
    }
  }
}

/** Null when there is nothing to say. */
async function compare(
  { config, matchId, copy, end, aiCuts, open }: Check,
  found: Partial<CopyCheck>,
  signal: AbortSignal,
  restMs: number,
): Promise<Pick<CopyCheck, 'outcome' | 'part' | 'reason'> | null> {
  const [kept, live] = await Promise.all([copy, end])
  if (!kept) {
    return null
  }
  found.copyBytes = kept.image.length + kept.tape.length
  const reason = aiCuts ? unfit() : 'ai-cuts-unknown'
  if (reason) {
    return { outcome: 'skipped', reason }
  }
  await new Promise((resolve) => setTimeout(resolve, restMs))
  signal.throwIfAborted()
  const played = inputsOf(live.tape)
  const unpacked = await unpackCopy(kept, { config, inputs: played.map(({ sent }) => sent) })
  if (typeof unpacked === 'string') {
    return { outcome: 'failed', reason: unpacked }
  }
  const later = played.slice(inputsOf(unpacked.tape).length)
  found.inputs = later.length
  if (!later.length) {
    return { outcome: 'skipped', reason: 'nothing-after' }
  }
  signal.throwIfAborted()
  const startedAt = performance.now()
  const engine = open()
  const drop = () => engine.dispose()
  signal.addEventListener('abort', drop)
  try {
    const { source } = await engine.restoreMatch(matchId, unpacked, aiCuts)
    // The engine waits for an answer, so its random stream then stands where it stood. Anything else, such
    // as a concession, may have come in the middle of a computer turn, which no replay can hit again.
    let midTurn = false
    let part: string | null = null
    for (const { sent, random } of later) {
      const same = (await engine.sendAndWait(source, sent)) === random
      const answers = !!(await greInput(sent))?.respId
      if (!same && answers) {
        part = 'random'
        break
      }
      midTurn = !same || (midTurn && !answers)
    }
    if (await engine.liveAiClock()) {
      return { outcome: 'failed', reason: 'ai-search-unrepeatable' }
    }
    part ??= await differentPart(live, await engine.stand(source), framesOf(unpacked.tape).length)
    return !part
      ? { outcome: 'same' }
      : midTurn
        ? { outcome: 'failed', reason: 'input-timing' }
        : { outcome: 'different', part }
  } finally {
    found.durationMs = performance.now() - startedAt
    signal.removeEventListener('abort', drop)
    drop()
  }
}

const inputsOf = (tape: TapeEvent[]) => tape.flatMap((event) => ('sent' in event ? [event] : []))
const framesOf = (tape: TapeEvent[]) =>
  tape.flatMap((event) => ('frame' in event ? [event.frame] : []))

async function decoded(tape: TapeEvent[], from = 0) {
  const batches = []
  for (const bytes of framesOf(tape).slice(from)) {
    const { greToClientEvent } = await decodeMessage('MatchServiceToClientMessage', bytes)
    batches.push({
      messages: greToClientEvent?.greToClientMessages ?? [],
      digest: frameDigest(bytes),
    })
  }
  return batches
}

/** Null when both games ended alike: in every byte sent since the copy, or else on the same board. */
async function differentPart(live: Stand, again: Stand, held: number): Promise<string | null> {
  if (live.random !== again.random) {
    return 'random'
  }
  const [sent, sentAgain] = await Promise.all(
    [live, again].map(async ({ tape }) => {
      const chain = new FrameChain()
      const batches = await decoded(tape, held)
      batches.forEach((batch) => chain.add(batch))
      return chain.check()?.frames
    }),
  )
  if (sent === sentAgain) {
    return null
  }
  const [board, boardAgain] = await Promise.all(
    [live, again].map(async ({ tape }) => {
      let state: GameState = EMPTY_GAME_STATE
      for (const { messages } of await decoded(tape)) {
        for (const { gameStateMessage } of messages) {
          state = gameStateMessage ? applyGsm(state, gameStateMessage) : state
        }
      }
      return JSON.parse(fingerprintState(state)) as Record<string, unknown>
    }),
  )
  return (
    Object.keys({ ...board, ...boardAgain }).find(
      (part) => JSON.stringify(board![part]) !== JSON.stringify(boardAgain![part]),
    ) ?? null
  )
}
