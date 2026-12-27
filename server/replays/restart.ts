import type { ReplayRestart } from '../contract/replay-delivery.ts'
import { InvalidReplay, requireReplay, type AppendedJournal, type ReplayBundle } from './journal.ts'

export class ReplayPrefixMissing extends InvalidReplay {
  constructor() {
    super('Replay chunk has a gap')
  }
}

export class ReplayRestartConflict extends Error {
  constructor() {
    super('Replay restart conflicts with retained journal')
  }
}

/** A restart can seed an empty journal or resend its own prefix, never take over another journal. */
export function checkReplayRestart(
  prior: AppendedJournal | null,
  afterSeq: number,
  chunk: ReplayBundle,
  restart?: ReplayRestart,
): void {
  if (restart) {
    if (prior && prior.restart?.id !== restart.id) {
      throw new ReplayRestartConflict()
    }
    requireReplay(prior || chunk.events.length, 'A replay restart needs its first event')
    requireReplay(!restart.more || !chunk.status.complete, 'Replay restart is not yet complete')
  } else if (prior?.restart?.more) {
    // A rebuilt tab cannot skip the uncommitted part of an interrupted refill.
    throw new ReplayRestartConflict()
  }
  if (afterSeq > (prior?.seq ?? 0)) {
    throw prior ? new InvalidReplay('Replay chunk has a gap') : new ReplayPrefixMissing()
  }
}

export function restartForAppend(
  prior: AppendedJournal | null,
  restart?: ReplayRestart,
): AppendedJournal['restart'] {
  return restart
    ? {
        id: restart.id,
        more: prior?.restart?.more !== false && restart.more,
        archiveId: prior?.restart?.archiveId ?? crypto.randomUUID(),
      }
    : prior?.restart
}
