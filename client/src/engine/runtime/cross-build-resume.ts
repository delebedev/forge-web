import {
  BrowserRecoveryError,
  greInput,
  type ReplayPlan,
} from '@engine/worker/browser-match-recovery'
import { savedPlan, type SavedMatch, type SavedMatchStorage } from './saved-match'

export const CROSS_BUILD_RESUME_MS = 60_000

/** One explicitly configured, directed engine pair, never inferred from release ordering. */
export function crossBuildTarget(saved: SavedMatch, pair: string | undefined): string | null {
  const [from, to, extra] = pair?.split(':') ?? []
  const { execution, privateMatch, gameType, challengeId, courseEvent, engineBuild } = saved.config
  return execution === 'browser' &&
    !privateMatch &&
    !challengeId &&
    !courseEvent &&
    (gameType === 'constructed' || gameType === 'commander') &&
    from &&
    to &&
    from !== to &&
    extra === undefined &&
    from === engineBuild
    ? to
    : null
}

export class ResumeTrial {
  selected: boolean | null = null
  readonly saved: SavedMatch
  readonly to: string

  constructor(saved: SavedMatch, to: string) {
    this.saved = saved
    this.to = to
  }

  async plan(
    releaseId: () => Promise<string>,
    storage: SavedMatchStorage | null,
    signal: AbortSignal,
    boundDeadline: () => void,
    runningElsewhere: () => Promise<boolean>,
  ): Promise<ReplayPlan | undefined> {
    // Resolve the release under the trial cap too, without changing the same-build worker's budget.
    const preflight = AbortSignal.any([signal, AbortSignal.timeout(CROSS_BUILD_RESUME_MS)])
    const whenAborted = (until: AbortSignal) =>
      new Promise<never>((_, reject) => {
        until.addEventListener('abort', () => reject(until.reason), { once: true })
      })
    this.selected = (await Promise.race([releaseId(), whenAborted(preflight)])) === this.to
    if (!this.selected) {
      return
    }
    boundDeadline()
    signal.throwIfAborted()
    const stopped = whenAborted(signal)
    if (await Promise.race([runningElsewhere(), stopped])) {
      throw new BrowserRecoveryError(
        'This game is running in another tab.',
        'cross-build-unverified',
      )
    }
    return Promise.race([crossBuildPlan(this.saved, this.to, storage), stopped])
  }
}

export async function crossBuildPlan(
  saved: SavedMatch,
  to: string,
  storage: SavedMatchStorage | null,
) {
  const { config, checkpoint, aiCuts } = saved
  const unverified = () =>
    new BrowserRecoveryError(
      'The save does not have a verifiable cross-build checkpoint.',
      'cross-build-unverified',
    )
  if (
    config.execution !== 'browser' ||
    config.privateMatch ||
    config.challengeId ||
    config.courseEvent ||
    (config.gameType !== 'constructed' && config.gameType !== 'commander') ||
    !Number.isSafeInteger(config.seed) ||
    !config.seat1Deck ||
    !config.seat2Deck ||
    !checkpoint ||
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
  const plan = await savedPlan(saved)
  const answer = await greInput(saved.inputs[checkpoint.inputCount]!)
  if (!answer?.respId || answer.respId !== checkpoint.request.msgId || plan.tail.length !== 1) {
    throw unverified()
  }
  if (!(await storage?.claimCrossBuild(saved))) {
    throw new BrowserRecoveryError(
      'This save cannot start another cross-build replay.',
      'cross-build-already-tried',
    )
  }
  return { ...plan, crossBuildTo: to }
}
