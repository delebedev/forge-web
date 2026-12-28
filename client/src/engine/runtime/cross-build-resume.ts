import {
  BrowserRecoveryError,
  greInput,
  type ReplayPlan,
} from '@engine/worker/browser-match-recovery'
import { savedPlan, type SavedMatch, type SavedMatchStorage } from './saved-match'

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
const unverified = () =>
  new BrowserRecoveryError(
    'The save does not have a verifiable cross-build checkpoint.',
    'cross-build-unverified',
  )

export class ResumeTrial {
  selected: boolean | null = null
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
    const stopped = new Promise<never>((_, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true })
    })
    // Keep the ordinary budget until the manifest actually identifies the destination.
    const destination = await Promise.race([releaseId(), stopped])
    if (!knownEngineId(destination) || !knownEngineId(this.saved.config.engineBuild)) {
      throw unverified()
    }
    this.selected = destination !== this.saved.config.engineBuild
    if (!this.selected) {
      return
    }
    signal.throwIfAborted()
    boundDeadline()
    signal.throwIfAborted()
    if (await Promise.race([runningElsewhere(), stopped])) {
      throw new BrowserRecoveryError(
        'This game is running in another tab.',
        'cross-build-unverified',
      )
    }
    return Promise.race([crossBuildPlan(this.saved, destination, storage, signal), stopped])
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
  if (
    !isCrossBuildSolo(saved) ||
    !knownEngineId(config.engineBuild) ||
    !knownEngineId(to) ||
    to === config.engineBuild ||
    !Number.isSafeInteger(config.seed) ||
    !config.seat1Deck ||
    !config.seat2Deck ||
    !checkpoint ||
    !checkpoint.request?.msgId ||
    !Number.isSafeInteger(checkpoint.stateId) ||
    checkpoint.stateId <= 0 ||
    typeof checkpoint.fingerprint !== 'string' ||
    !checkpoint.fingerprint ||
    checkpoint.random == null ||
    !Number.isSafeInteger(checkpoint.random) ||
    checkpoint.random < 0 ||
    !Number.isSafeInteger(checkpoint.inputCount) ||
    checkpoint.inputCount < 1 ||
    checkpoint.inputCount !== saved.inputs.length - 1 ||
    !Array.isArray(aiCuts) ||
    aiCuts.length !== 0
  ) {
    throw unverified()
  }
  const plan = await savedPlan(saved, signal)
  signal.throwIfAborted()
  const answer = await greInput(saved.inputs[checkpoint.inputCount]!)
  signal.throwIfAborted()
  if (!answer?.respId || answer.respId !== checkpoint.request.msgId || plan.tail.length !== 1) {
    throw unverified()
  }
  if (!(await storage?.claimCrossBuild(saved, signal))) {
    throw new BrowserRecoveryError(
      'This save cannot start another cross-build replay.',
      'cross-build-already-tried',
    )
  }
  return { ...plan, crossBuildTo: to }
}
