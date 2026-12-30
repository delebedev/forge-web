import { ClientToMatchServiceMessageType } from '@engine/generated/gre'
import { decodeMessage } from '@engine/wire/gre-proto'
import { replayInputs, replaySlice, type ReplayPlan } from '@engine/worker/browser-match-recovery'
import type { SavedMatch } from './saved-match'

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

/** Rebuild up to the saved answer, check its request and board, then send the remaining inputs. */
export async function savedPlan(saved: SavedMatch, signal?: AbortSignal): Promise<ReplayPlan> {
  const checkpoint = saved.checkpoint
  const split = checkpoint ? Math.min(checkpoint.inputCount, saved.inputs.length) : 0
  const inputs = await replayInputs(saved.inputs, signal)
  return {
    engineBuild: saved.config.engineBuild,
    aiCuts: saved.aiCuts ?? null,
    viewerSeatId: 1,
    prefix: replaySlice(inputs, 0, split),
    target: checkpoint
      ? {
          request: checkpoint.request,
          stateId: checkpoint.stateId,
          fingerprint: checkpoint.fingerprint,
          check: checkpoint.check,
          random: checkpoint.random ?? null,
        }
      : null,
    tail: replaySlice(inputs, split),
  }
}
