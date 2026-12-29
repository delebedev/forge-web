import { replayInputs, replaySlice, type ReplayPlan } from '@engine/worker/browser-match-recovery'
import type { SavedMatch } from './saved-match'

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
          random: checkpoint.random ?? null,
        }
      : null,
    tail: replaySlice(inputs, split),
  }
}
