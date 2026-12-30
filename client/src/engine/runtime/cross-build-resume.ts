import {
  BrowserRecoveryError,
  greInput,
  type ReplayPlan,
} from '@engine/worker/browser-match-recovery'
import type { SavedMatch, SavedMatchStorage } from './saved-match'
import { savedPlan } from './saved-match-plan'
import { untilAborted } from './saved-match-idb'
import type { CrossBuildVerificationFailure } from '@shared/observability/analytics'

export const CROSS_BUILD_RESUME_MS = 60_000

/** Production is on by default; an explicit setting is honored only when it is `on`. */
export function crossBuildResumeEnabled(production: boolean, setting?: string): boolean {
  return setting === undefined ? production : setting === 'on'
}

export function isCrossBuildSolo(saved: SavedMatch): boolean {
  const { execution, privateMatch, gameType, challengeId, courseEvent } = saved.config
  return (
    execution === 'browser' &&
    !privateMatch &&
    !challengeId &&
    !courseEvent &&
    (gameType === 'constructed' || gameType === 'commander')
  )
}

const knownEngineId = (id: unknown) => typeof id === 'string' && /^[0-9a-f]{64}$/.test(id)
const unverified = (reason: CrossBuildVerificationFailure) =>
  new BrowserRecoveryError('The save does not have a verifiable cross-build checkpoint.', reason)

export class ResumeTrial {
  selected: boolean | null = null
  destination?: string
  readonly saved: SavedMatch

  constructor(saved: SavedMatch) {
    this.saved = saved
  }

  async plan(
    releaseId: () => Promise<string>,
    storage: SavedMatchStorage | null,
    signal: AbortSignal,
    boundDeadline: () => void,
    runningElsewhere: () => Promise<boolean>,
  ): Promise<ReplayPlan | undefined> {
    signal.throwIfAborted()
    // Keep the ordinary budget until the manifest actually identifies the destination.
    const destination = (this.destination = await untilAborted(releaseId(), signal))
    if (!knownEngineId(destination) || !knownEngineId(this.saved.config.engineBuild)) {
      throw unverified('cross-build-engine-unknown')
    }
    this.selected = destination !== this.saved.config.engineBuild
    if (!this.selected) {
      return
    }
    signal.throwIfAborted()
    boundDeadline()
    signal.throwIfAborted()
    if (await untilAborted(runningElsewhere(), signal)) {
      throw new BrowserRecoveryError('This game is running in another tab.', 'running-elsewhere')
    }
    return untilAborted(crossBuildPlan(this.saved, destination, storage, signal), signal)
  }
}

export async function crossBuildPlan(
  saved: SavedMatch,
  to: string,
  storage: SavedMatchStorage | null,
  signal: AbortSignal,
) {
  signal.throwIfAborted()
  const { config, checkpoint, aiCuts } = saved
  if (!knownEngineId(config.engineBuild) || !knownEngineId(to)) {
    throw unverified('cross-build-engine-unknown')
  }
  if (
    !isCrossBuildSolo(saved) ||
    to === config.engineBuild ||
    !Number.isSafeInteger(config.seed) ||
    !config.seat1Deck ||
    !config.seat2Deck
  ) {
    throw unverified('cross-build-ineligible')
  }
  if (
    !checkpoint ||
    !checkpoint.request?.msgId ||
    !Number.isSafeInteger(checkpoint.stateId) ||
    checkpoint.stateId <= 0 ||
    typeof checkpoint.fingerprint !== 'string' ||
    !checkpoint.fingerprint
  ) {
    throw unverified('cross-build-checkpoint-missing')
  }
  if (
    checkpoint.random == null ||
    !Number.isSafeInteger(checkpoint.random) ||
    checkpoint.random < 0
  ) {
    throw unverified('cross-build-rng-missing')
  }
  if (!Array.isArray(aiCuts)) {
    throw unverified('cross-build-ai-cuts-missing')
  }
  if (aiCuts.length !== 0) {
    throw unverified('cross-build-ai-cut-recorded')
  }
  if (
    !Number.isSafeInteger(checkpoint.inputCount) ||
    checkpoint.inputCount < 1 ||
    checkpoint.inputCount !== saved.inputs.length - 1
  ) {
    throw unverified('cross-build-tail-unverified')
  }
  const plan = await savedPlan(saved, signal)
  signal.throwIfAborted()
  const answer = await greInput(saved.inputs[checkpoint.inputCount]!)
  signal.throwIfAborted()
  if (!answer?.respId || answer.respId !== checkpoint.request.msgId || plan.tail.length !== 1) {
    throw unverified('cross-build-tail-unverified')
  }
  if (!(await storage?.claimCrossBuild(saved, signal))) {
    throw new BrowserRecoveryError(
      'This save cannot start another cross-build replay.',
      'cross-build-already-tried',
    )
  }
  return { ...plan, crossBuildTo: to }
}
