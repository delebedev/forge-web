import { expect, it } from 'bun:test'
import { ClientMessageType, GREMessageType } from '@engine/generated/gre'
import { buildBootstrapMessages } from '@engine/wire/gre-bootstrap'
import { buildGreWrapper } from '@engine/wire/gre-proto'
import { crossBuildPlan, crossBuildTarget } from './cross-build-resume'
import { MemorySavedMatches, type SavedMatch } from './saved-match'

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
      engineBuild: 'original',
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

it('arms only the explicitly directed pair for supported solo modes', async () => {
  const saved = await eligible()
  expect(crossBuildTarget(saved, undefined)).toBeNull()
  expect(crossBuildTarget(saved, 'candidate:original')).toBeNull()
  expect(crossBuildTarget(saved, 'original:candidate')).toBe('candidate')
  saved.config.privateMatch = true
  expect(crossBuildTarget(saved, 'original:candidate')).toBeNull()
})

it.each<[string, (saved: SavedMatch) => void]>([
  [
    'no checkpoint',
    (s) => {
      s.checkpoint = null
    },
  ],
  [
    'no RNG marker',
    (s) => {
      delete s.checkpoint!.random
    },
  ],
  [
    'no AI cut field',
    (s) => {
      delete s.aiCuts
    },
  ],
  [
    'nonempty AI cuts',
    (s) => {
      s.aiCuts = [18]
    },
  ],
  [
    'missing answer',
    (s) => {
      s.inputs.pop()
    },
  ],
  [
    'unchecked tail',
    (s) => {
      s.inputs.push(s.inputs.at(-1)!)
    },
  ],
  [
    'unbound answer',
    (s) => {
      s.checkpoint!.request.msgId = 51
    },
  ],
])('does not admit or consume the trial for %s', async (_name, invalidate) => {
  const storage = new MemorySavedMatches()
  storage.saved = await eligible()
  const invalid = structuredClone(storage.saved)
  invalidate(invalid)
  expect(
    await crossBuildPlan(invalid, 'candidate', storage).catch((error: unknown) => error),
  ).toMatchObject({
    reason: 'cross-build-unverified',
  })
  expect(await storage.claimCrossBuild(storage.saved)).toBe(true)
})

it('only claims once and never promotes over a newer save of the same match', async () => {
  const storage = new MemorySavedMatches()
  const saved = await eligible()
  storage.saved = structuredClone(saved)
  const plan = await crossBuildPlan(saved, 'candidate', storage)
  expect(plan).toMatchObject({ crossBuildTo: 'candidate', engineBuild: 'original' })
  expect(storage.saved).toEqual(saved)
  expect(
    await crossBuildPlan(saved, 'candidate', storage).catch((error: unknown) => error),
  ).toMatchObject({
    reason: 'cross-build-already-tried',
  })
  const newer = { ...saved, savedAt: saved.savedAt + 1 }
  storage.saved = newer
  expect(
    await storage
      .begin({ ...saved, config: { ...saved.config, engineBuild: 'candidate' } }, [], saved)
      .catch((error: unknown) => error),
  ).toMatchObject({ name: 'SavedMatchReplaced' })
  expect(storage.saved).toEqual(newer)
})
