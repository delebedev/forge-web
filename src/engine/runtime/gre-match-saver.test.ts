import { afterEach, expect, it, spyOn } from 'bun:test'
import * as analytics from '@shared/observability/analytics'
import { buildBootstrapMessages } from '@engine/wire/gre-bootstrap'
import { buildGreWrapper } from '@engine/wire/gre-proto'
import type { GREToClientMessage } from '@engine/generated/gre'
import { GreMatchSaver } from './gre-match-saver'
import { MemorySavedMatches, savedPlan } from './saved-match'

const config = {
  execution: 'browser' as const,
  attemptId: 'attempt-1',
  matchId: 'match-1',
  gameType: 'constructed' as const,
  seat1Deck: '60 Forest',
  seat2Deck: '60 Mountain',
  seed: 42,
  engineBuild: 'engine-a',
}
const request = { type: 30, msgId: 5, gameStateId: 4, systemSeatIds: [1] } as GREToClientMessage

const spies: { mockRestore(): void }[] = []
afterEach(() => spies.splice(0).forEach((spy) => spy.mockRestore()))

it('saves each input as it is sent and checkpoints each answer', async () => {
  const storage = new MemorySavedMatches()
  const saver = new GreMatchSaver(storage)
  saver.sourceAttached(config)
  const bootstrap = await buildBootstrapMessages('match-1', 1)
  const keep = await buildGreWrapper({
    type: 15,
    gameStateId: 2,
    performActionResp: { actions: [{ actionType: 5 }] },
  })
  const answer = await buildGreWrapper({
    type: 15,
    gameStateId: 4,
    respId: 5,
    performActionResp: { actions: [{ actionType: 5 }] },
  })
  const later = await buildGreWrapper({
    type: 15,
    gameStateId: 6,
    performActionResp: { actions: [{ actionType: 5 }] },
  })
  bootstrap.forEach((bytes) => saver.framesSent(bytes))
  saver.framesSent(keep)
  saver.framesFolded([request])
  saver.framesSent(answer)
  saver.framesSent(later)
  await saver.settled()

  const saved = (await storage.load())!
  expect(saved.inputs).toHaveLength(bootstrap.length + 3)
  expect(saved.checkpoint).toMatchObject({
    inputCount: bootstrap.length + 1,
    request,
    stateId: 4,
  })
  // The replay sends its own handshake, then rebuilds to the answer and checks it.
  const plan = await savedPlan(saved)
  expect(plan).toMatchObject({ engineBuild: 'engine-a', prefix: [keep], tail: [answer, later] })
  expect(plan.target?.request).toEqual(request)

  saver.sessionFinished()
  await saver.settled()
  expect(await storage.load()).toBeNull()
})

it('a failed write stops saving the match and forgets it', async () => {
  const resume = spyOn(analytics, 'trackGameResume').mockImplementation(() => {})
  spies.push(resume)
  const storage = new MemorySavedMatches()
  const saver = new GreMatchSaver(storage)
  saver.sourceAttached(config)
  await saver.settled()
  // A full disk rejects the write; deleting still works.
  spyOn(storage, 'append').mockRejectedValueOnce(new DOMException('full', 'QuotaExceededError'))
  saver.framesSent(
    await buildGreWrapper({
      type: 15,
      gameStateId: 2,
      performActionResp: { actions: [{ actionType: 5 }] },
    }),
  )
  await saver.settled()
  saver.framesSent(
    await buildGreWrapper({
      type: 15,
      gameStateId: 3,
      performActionResp: { actions: [{ actionType: 5 }] },
    }),
  )
  await saver.settled()

  expect(resume).toHaveBeenCalledWith(
    'save-failed',
    expect.objectContaining({ attemptId: 'attempt-1' }),
    expect.objectContaining({ reason: 'save-failed', error: 'QuotaExceededError' }),
  )
  expect(await storage.load()).toBeNull()
})

it('private matches are not saved', async () => {
  const storage = new MemorySavedMatches()
  const saver = new GreMatchSaver(storage)
  saver.sourceAttached({ ...config, privateMatch: true })
  saver.framesSent(
    await buildGreWrapper({
      type: 15,
      gameStateId: 2,
      performActionResp: { actions: [{ actionType: 5 }] },
    }),
  )
  await saver.settled()
  expect(await storage.load()).toBeNull()
})
