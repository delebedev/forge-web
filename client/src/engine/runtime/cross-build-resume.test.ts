import { expect, it, spyOn } from 'bun:test'
import { ClientMessageType, GREMessageType } from '@engine/generated/gre'
import { buildBootstrapMessages } from '@engine/wire/gre-bootstrap'
import { buildGreWrapper } from '@engine/wire/gre-proto'
import {
  crossBuildPlan,
  crossBuildResumeEnabled,
  isCrossBuildSolo,
  ResumeTrial,
} from './cross-build-resume'
import { MemorySavedMatches, type SavedMatch } from './saved-match'

const signal = new AbortController().signal
const sourceEngine = 'a'.repeat(64)
const candidateEngine = 'b'.repeat(64)

async function eligible(): Promise<SavedMatch> {
  const bootstrap = await buildBootstrapMessages('solo-1', 1)
  const answer = await buildGreWrapper({
    type: ClientMessageType.PerformActionResp,
    gameStateId: 9,
    respId: 11,
  })
  return {
    attemptId: 'attempt-1',
    config: {
      attemptId: 'attempt-1',
      matchId: 'solo-1',
      execution: 'browser',
      gameType: 'commander',
      engineBuild: sourceEngine,
      seed: 42,
      seat1Deck: 'deck one',
      seat2Deck: 'deck two',
    },
    startedAt: 0,
    savedAt: 1,
    turn: 2,
    aiCuts: [],
    inputs: [...bootstrap, answer],
    checkpoint: {
      inputCount: bootstrap.length,
      request: { type: GREMessageType.ActionsAvailableReq, msgId: 11, gameStateId: 9 },
      stateId: 9,
      random: 0,
      fingerprint: 'visible-board',
    },
  }
}

it('enables production without configuration and honors the off switch', () => {
  expect(crossBuildResumeEnabled(true)).toBe(true)
  expect(crossBuildResumeEnabled(true, 'off')).toBe(false)
  expect(crossBuildResumeEnabled(true, 'unexpected')).toBe(false)
  expect(crossBuildResumeEnabled(false)).toBe(false)
  expect(crossBuildResumeEnabled(false, 'on')).toBe(true)
})

it('only tries supported solo modes', async () => {
  const saved = await eligible()
  expect(isCrossBuildSolo(saved)).toBe(true)
  saved.config.privateMatch = true
  expect(isCrossBuildSolo(saved)).toBe(false)
  expect(
    isCrossBuildSolo({
      ...saved,
      config: { ...saved.config, privateMatch: false, gameType: 'sealed' },
    }),
  ).toBe(false)
})

it.each<[string, (saved: SavedMatch) => void, string]>([
  [
    'an unknown source engine',
    (s) => {
      s.config.engineBuild = 'unknown'
    },
    'cross-build-engine-unknown',
  ],
  [
    'an unsupported game',
    (s) => {
      s.config.privateMatch = true
    },
    'cross-build-ineligible',
  ],
  [
    'no checkpoint',
    (s) => {
      s.checkpoint = null
    },
    'cross-build-checkpoint-missing',
  ],
  [
    'no RNG marker',
    (s) => {
      delete s.checkpoint!.random
    },
    'cross-build-rng-missing',
  ],
  [
    'no AI cut field',
    (s) => {
      delete s.aiCuts
    },
    'cross-build-ai-cuts-missing',
  ],
  [
    'nonempty AI cuts',
    (s) => {
      s.aiCuts = [18]
    },
    'cross-build-ai-cut-recorded',
  ],
  [
    'missing answer',
    (s) => {
      s.inputs.pop()
    },
    'cross-build-tail-unverified',
  ],
  [
    'unchecked tail',
    (s) => {
      s.inputs.push(s.inputs.at(-1)!)
    },
    'cross-build-tail-unverified',
  ],
  [
    'unbound answer',
    (s) => {
      s.checkpoint!.request.msgId = 51
    },
    'cross-build-tail-unverified',
  ],
])('does not admit or consume the trial for %s', async (_name, invalidate, reason) => {
  const storage = new MemorySavedMatches()
  storage.saved = await eligible()
  const invalid = structuredClone(storage.saved)
  invalidate(invalid)
  expect(
    await crossBuildPlan(invalid, candidateEngine, storage, signal).catch(
      (error: unknown) => error,
    ),
  ).toMatchObject({
    reason,
  })
  expect(await storage.claimCrossBuild(storage.saved, signal)).toBe(true)
})

it('tries a different destination once and never promotes over a newer save', async () => {
  const storage = new MemorySavedMatches()
  const saved = await eligible()
  storage.saved = structuredClone(saved)
  for (const unknown of ['', 'unknown', sourceEngine]) {
    expect(
      await crossBuildPlan(saved, unknown, storage, signal).catch((error: unknown) => error),
    ).toMatchObject({
      reason: unknown === sourceEngine ? 'cross-build-ineligible' : 'cross-build-engine-unknown',
    })
  }
  const plan = await crossBuildPlan(saved, candidateEngine, storage, signal)
  expect(plan).toMatchObject({ crossBuildTo: candidateEngine, engineBuild: sourceEngine })
  expect(storage.saved).toEqual(saved)
  for (const destination of [candidateEngine, 'c'.repeat(64)]) {
    expect(
      await crossBuildPlan(saved, destination, storage, signal).catch((error: unknown) => error),
    ).toMatchObject({ reason: 'cross-build-already-tried' })
  }
  const newer = { ...saved, savedAt: saved.savedAt + 1 }
  storage.saved = newer
  const destination = {
    ...saved,
    attemptId: 'candidate-attempt',
    config: { ...saved.config, attemptId: 'candidate-attempt', engineBuild: candidateEngine },
  }
  expect(
    await storage.promote(saved, destination, signal).catch((error: unknown) => error),
  ).toMatchObject({ name: 'SavedMatchReplaced' })
  expect(storage.saved).toEqual(newer)
})

it('does not fall back to ordinary resume when identical release IDs are malformed', async () => {
  const saved = await eligible()
  saved.config.engineBuild = 'invalid'
  const trial = new ResumeTrial(saved)
  const startTrial = () => {
    throw new Error('must not try on unknown versions')
  }
  expect(
    await trial
      .plan(async () => 'invalid', null, signal, startTrial, startTrial)
      .catch((error: unknown) => error),
  ).toMatchObject({ reason: 'cross-build-engine-unknown' })
  expect(trial.selected).toBeNull()
})

it('keeps the ordinary budget while waiting to identify the source release', async () => {
  let identify!: (release: string) => void
  const manifest = new Promise<string>((resolve) => {
    identify = resolve
  })
  // If the trial clock starts early, it fires before the delayed manifest.
  const timeout = spyOn(AbortSignal, 'timeout').mockImplementation(() => {
    const early = new AbortController()
    queueMicrotask(() => early.abort())
    return early.signal
  })
  try {
    const trial = new ResumeTrial(await eligible())
    const unexpected = () => {
      throw new Error('not a destination trial')
    }
    const planned = trial.plan(() => manifest, null, signal, unexpected, unexpected)
    await Promise.resolve()
    identify(sourceEngine)
    expect(await planned).toBeUndefined()
    expect(trial.selected).toBe(false)
    expect(timeout).not.toHaveBeenCalled()
  } finally {
    timeout.mockRestore()
  }
})

it('does not reach the claim when cancellation interrupts input decoding', async () => {
  const saved = await eligible()
  const store = new MemorySavedMatches()
  store.saved = structuredClone(saved)
  const controller = new AbortController()
  const claim = spyOn(store, 'claimCrossBuild')
  saved.inputs = new Proxy(saved.inputs, {
    get(target, key) {
      if (key === '0') {
        controller.abort()
      }
      return Reflect.get(target, key)
    },
  })
  expect(
    await crossBuildPlan(saved, candidateEngine, store, controller.signal).catch(
      (error: unknown) => error,
    ),
  ).toBe(controller.signal.reason)
  expect(claim).not.toHaveBeenCalled()
})
