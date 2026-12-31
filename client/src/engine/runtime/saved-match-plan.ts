import { ClientToMatchServiceMessageType } from '@engine/generated/gre'
import { decodeMessage } from '@engine/wire/gre-proto'
import { replayInputs, replaySlice, type ReplayPlan } from '@engine/worker/browser-match-recovery'
import { tapeInputs, type EngineCopy } from '@engine/worker/engine-tape'
import type { EngineCopyUse } from '@shared/observability/analytics'
import { unpackCopy } from './match-copies'
import type { SavedMatch, SavedMatchStorage } from './saved-match'

/** A save before the first GRE input does not yet have a game to offer. */
export async function isHandshakeOnly(saved: SavedMatch): Promise<boolean> {
  if (saved.checkpoint) {
    return false
  }
  try {
    for (const bytes of saved.inputs) {
      const message = await decodeMessage('ClientToMatchServiceMessage', bytes)
      const type = message['clientToMatchServiceMessageType']
      if (
        type !== ClientToMatchServiceMessageType.AuthenticateRequest &&
        type !== ClientToMatchServiceMessageType.ClientToMatchDoorConnectRequest
      ) {
        return false
      }
    }
    return true
  } catch {
    // An unreadable input isn't evidence that nothing was played.
    return false
  }
}

/** The save's engine copy when it has a sound one, or why it has none. */
export async function savedCopy(
  storage: SavedMatchStorage,
  saved: SavedMatch,
): Promise<EngineCopy | EngineCopyUse> {
  try {
    const copy = await storage.loadCopy(saved.attemptId)
    return copy ? await unpackCopy(copy, saved) : 'absent'
  } catch {
    return 'unreadable'
  }
}

/**
 * Rebuild up to the saved answer, check its request and board, then send the remaining inputs. A
 * `copy` of the engine stands for the inputs it had taken.
 */
export async function savedPlan(
  saved: SavedMatch,
  signal?: AbortSignal,
  copy?: EngineCopy,
): Promise<ReplayPlan> {
  const checkpoint = saved.checkpoint
  const split = checkpoint ? Math.min(checkpoint.inputCount, saved.inputs.length) : 0
  const inputs = await replayInputs(saved.inputs, signal)
  const held = copy ? tapeInputs(copy.tape).length : 0
  return {
    ...(copy ? { copy: { engine: copy, answerAt: split < held ? split : null } } : {}),
    engineBuild: saved.config.engineBuild,
    aiCuts: saved.aiCuts ?? null,
    viewerSeatId: 1,
    prefix: replaySlice(inputs, held, Math.max(held, split)),
    target: checkpoint
      ? {
          request: checkpoint.request,
          stateId: checkpoint.stateId,
          fingerprint: checkpoint.fingerprint,
          check: checkpoint.check,
          random: checkpoint.random ?? null,
        }
      : null,
    tail: replaySlice(inputs, Math.max(held, split)),
  }
}
