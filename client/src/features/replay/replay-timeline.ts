/**
 * Where the interesting moments are in a transcript.
 *
 * The stack is occupied for a small fraction of a game — in the sample, 66 of
 * 463 frames across ten short stretches. Scrubbing at random or watching it play
 * means missing every one of them, so the transport marks them and can jump to
 * them.
 *
 * Computed by folding the frames a second time with the same fold the store
 * uses, on the tables only: no projection, no card lookup, no store. It runs
 * once when a bundle loads.
 */
import { EMPTY_GAME_STATE, applyGsm } from '@engine/state/gre-accumulator'
import type { GreNormalizer } from '@engine/replay/gre-enum-names'
import type { TranscriptFrame } from '@engine/replay/gre-transcript'
import { stackEntryCount } from '@engine/state/gre-zone-queries'
import { ZoneType, GREMessageType, type GREToClientMessage } from '@engine/generated/gre'

/** Stack-occupied stretches, as transport positions (frames applied). */
export type ReplayTimeline = {
  openingHand?: number
  turns: { turn: number; frame: number }[]
  batchEnds: number[]
  /** `occupied[n]` is true when the stack holds something at position n + 1. */
  occupied: boolean[]
  runs: { start: number; end: number }[]
}

export function buildReplayTimeline(
  frames: TranscriptFrame[],
  normalizer: GreNormalizer,
): ReplayTimeline {
  let state = EMPTY_GAME_STATE
  const occupied: boolean[] = []

  let openingHand: number | undefined
  const turns: ReplayTimeline['turns'] = []
  const batchEnds: number[] = []
  for (const [index, frame] of frames.entries()) {
    batchEnds[frame.batchIndex] = index + 1
    const message: GREToClientMessage = normalizer.normalize(frame.message).message

    if (
      message.type === GREMessageType.GameStateMessage ||
      message.type === GREMessageType.QueuedGameStateMessage
    ) {
      const payload = message.gameStateMessage
      if (payload) {
        state = applyGsm(state, payload)
        const turn = state.turn.turnNumber
        if (
          !openingHand &&
          !turn &&
          payload.zones?.some((z) => z.type === ZoneType.Hand && z.objectInstanceIds?.length)
        ) {
          openingHand = index + 1
        }
        if (turn && turns.at(-1)?.turn !== turn) {
          turns.push({ turn, frame: index + 1 })
        }
      }
    }
    occupied.push(stackEntryCount(state.tables) > 0)
  }

  return { openingHand, turns, batchEnds, occupied, runs: runsOf(occupied) }
}

function runsOf(occupied: boolean[]): { start: number; end: number }[] {
  const runs: { start: number; end: number }[] = []
  let start = -1
  occupied.forEach((isOccupied, index) => {
    const position = index + 1
    if (isOccupied && start < 0) {
      start = position
    }
    if (!isOccupied && start >= 0) {
      runs.push({ start, end: position - 1 })
      start = -1
    }
  })
  if (start >= 0) {
    runs.push({ start, end: occupied.length })
  }
  return runs
}

/** The next stack stretch after `position`, wrapping to the first. */
export function nextStackRun(
  timeline: Pick<ReplayTimeline, 'runs' | 'occupied'>,
  position: number,
): number | null {
  if (timeline.runs.length === 0) {
    return null
  }
  const ahead = timeline.runs.find((run) => run.start > position)
  return (ahead ?? timeline.runs[0]!).start
}

/** Positions count applied GRE messages, including the initial handshake. */
export function linkedFrame(
  hash: string,
  timeline: ReplayTimeline,
  total: number,
  fallback: number,
) {
  const params = new URLSearchParams(hash.slice(1))
  if (params.has('f')) {
    const frame = Number(params.get('f'))
    return Number.isSafeInteger(frame) && frame >= 1 && frame <= total ? frame : null
  }
  if (params.has('turn')) {
    return timeline.turns.find((t) => t.turn === Number(params.get('turn')))?.frame ?? null
  }
  return fallback
}
