import { memoryStorage, replaceBrowserStorage } from '@shared/testing/storage-failures'
import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test'
import * as analytics from '@shared/observability/analytics'
import { buildBootstrapMessages } from '@engine/wire/gre-bootstrap'
import { buildGreWrapper } from '@engine/wire/gre-proto'
import type { GREToClientMessage } from '@engine/generated/gre'
import { commitRebuiltSave, GreMatchSaver } from './gre-match-saver'
import { BrowserReplayCollector } from '@engine/replay/browser-replay-collector'
import { RESYNC } from '@engine/worker/browser-match-recovery'
import { FrameChain } from '@engine/worker/frame-chain'
import { localStore } from '@shared/browser-storage'
import { copiesOver } from './match-copies'
import * as copies from './match-copies'
import { MemorySavedMatches } from './saved-match'
import { isSaveShort } from './saved-match-retirement'
import { savedPlan } from './saved-match-plan'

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
afterEach(() => {
  spies.splice(0).forEach((spy) => spy.mockRestore())
  localStore.removeItem('forge:gre:copying:solo')
  localStore.removeItem('forge:gre:saveShort')
})

it('commits the full input stream after the replay collector runs out of room for board frames', async () => {
  const storage = new MemorySavedMatches()
  const saver = new GreMatchSaver(storage)
  saver.sourceAttached(config)
  await saver.settled()
  const original = (await storage.load())!
  const collector = new BrowserReplayCollector(config, 16)
  collector.incoming([request])
  const input = Uint8Array.from(await buildGreWrapper({ type: 15, gameStateId: 4, respId: 5 }))
  collector.outgoing(input)
  expect(collector.snapshot('saved').status?.truncated).toBe(true)
  const destination = { ...config, attemptId: 'new-writer' }
  const rebuilt = await commitRebuiltSave(
    storage,
    destination,
    { collector, checkpoint: null, history: [request], batches: [], frames: new FrameChain() },
    original,
    new AbortController().signal,
  )
  expect(await storage.load()).toMatchObject({ attemptId: destination.attemptId, inputs: [input] })
  saver.sourceAttached(destination, collector, rebuilt)
  saver.framesSent(await buildGreWrapper({ type: 15, gameStateId: 4, respId: 5 }))
  await saver.settled()
  const extended = (await storage.load())!
  expect(extended.inputs).toHaveLength(2)
  expect(extended.checkpoint).toMatchObject({ inputCount: 1, request, stateId: 4 })
  expect((await savedPlan(extended)).target?.stateId).toBe(4)
})

it('saves each input as it is sent and checkpoints each answer', async () => {
  const storage = new MemorySavedMatches()
  const saver = new GreMatchSaver(storage)
  saver.sourceAttached({ ...config, frontendBuild: 'another-release' })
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
  const after = await buildGreWrapper({
    type: 15,
    gameStateId: 9,
    performActionResp: { actions: [{ actionType: 5 }] },
  })
  bootstrap.forEach((bytes) => saver.framesSent(bytes))
  saver.framesSent(keep)
  saver.framesFolded([request])
  saver.framesSent(answer)
  // The engine took the answer with its random stream 17 draws in.
  saver.inputArrived(answer, 17)
  // The AI's clock cut its decisions off at the engine's checks 4 and 9.
  saver.aiCut(4)
  saver.framesSent(later)
  saver.aiCut(9)
  // A resume handshakes again; the engine renumbers from there, so a replay must resync there too.
  bootstrap.forEach((bytes) => saver.framesSent(bytes))
  saver.framesSent(after)
  await saver.settled()

  const saved = (await storage.load())!
  expect(saved.inputs).toHaveLength(2 * bootstrap.length + 4)
  expect(saved.savedBy).toBe(analytics.ANALYTICS_RELEASE)
  expect(saved.config.frontendBuild).toBe('another-release')
  expect(saved.checkpoint).toMatchObject({
    inputCount: bootstrap.length + 1,
    request,
    stateId: 4,
    random: 17,
  })
  // The replay sends its own handshake, then rebuilds to the answer and checks it.
  const plan = await savedPlan(saved)
  expect(plan).toMatchObject({
    engineBuild: 'engine-a',
    prefix: [keep],
    tail: [answer, later, RESYNC, after],
  })
  expect(plan.target?.request).toEqual(request)
  // A replay that reaches the board with the random stream elsewhere has reached another game.
  expect(plan.target?.random).toBe(17)
  // A resume cuts the AI where the saved match did, whatever the device's speed.
  expect(saved.aiCuts).toEqual([4, 9])
  expect(plan.aiCuts).toEqual([4, 9])

  saver.sessionFinished('completed')
  await saver.settled()
  expect(await storage.load()).toBeNull()
})

it('a full store stops saving the match and keeps the committed prefix', async () => {
  const resume = spyOn(analytics, 'trackGameResume').mockImplementation(() => {})
  spies.push(resume)
  const storage = new MemorySavedMatches()
  const saver = new GreMatchSaver(storage)
  saver.sourceAttached(config)
  await saver.settled()
  const before = await storage.load()
  expect(before).not.toBeNull()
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
  expect(await storage.load()).toEqual(before)
  saver.sessionFinished('completed')
  await saver.settled()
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

it('stops saving, and leaves the save alone, once another page replaces it', async () => {
  const resume = spyOn(analytics, 'trackGameResume').mockImplementation(() => {})
  spies.push(resume)
  const storage = new MemorySavedMatches()
  const saver = new GreMatchSaver(storage)
  saver.sourceAttached(config)
  await saver.settled()
  // Another tab starts a game of its own.
  const other = { ...(await storage.load())!, attemptId: 'attempt-2' }
  await storage.begin(other, [])
  const input = await buildGreWrapper({
    type: 15,
    gameStateId: 2,
    performActionResp: { actions: [{ actionType: 5 }] },
  })
  saver.framesSent(input)
  saver.framesSent(input)
  await saver.settled()

  expect(await storage.load()).toMatchObject({ attemptId: 'attempt-2', inputs: [] })
  expect(resume).not.toHaveBeenCalled()
})

describe('the tab config a reload reads', () => {
  const KEY = 'forge:gre:lastMatchConfig'
  let storage: Storage
  let restore: () => void
  beforeEach(() => {
    storage = memoryStorage()
    storage.setItem(KEY, JSON.stringify(config))
    restore = replaceBrowserStorage(() => storage)
  })
  afterEach(() => restore())

  it('goes with its finished match, also when saving it failed', async () => {
    const saved = new MemorySavedMatches()
    saved.begin = () => Promise.reject(new DOMException('full', 'QuotaExceededError'))
    const saver = new GreMatchSaver(saved)
    saver.sourceAttached(config)
    await saver.settled()
    expect(storage.getItem(KEY)).not.toBeNull()
    saver.sessionFinished('completed')
    expect(storage.getItem(KEY)).toBeNull()
  })

  it('stays when it already names the next match', () => {
    const saver = new GreMatchSaver(new MemorySavedMatches())
    saver.sourceAttached(config)
    storage.setItem(KEY, JSON.stringify({ ...config, attemptId: 'attempt-2' }))
    saver.sessionFinished('left')
    expect(storage.getItem(KEY)).not.toBeNull()
  })
})

it('shows the turn reached before the next answer without changing the checkpoint', async () => {
  const storage = new MemorySavedMatches()
  const saver = new GreMatchSaver(storage)
  saver.sourceAttached(config)
  await saver.settled()
  const frame = { gameStateMessage: { turnInfo: { turnNumber: 3 } } } as GREToClientMessage
  saver.framesFolded([frame])
  saver.framesFolded([frame])
  await saver.settled()
  expect(await storage.load()).toMatchObject({ turn: 3, checkpoint: null, inputs: [] })
})

describe('a copy beside the moves', () => {
  const copy = { engineBuild: 'engine-a', image: new Uint8Array([1]), tape: [], random: 0 }
  const move = (state: number) =>
    buildGreWrapper({
      type: 15,
      gameStateId: state,
      performActionResp: { actions: [{ actionType: 5 }] },
    })
  const calm = () => new Promise((resolve) => setTimeout(resolve, 400))
  const until = async (done: () => boolean) => {
    while (!done()) {
      await Bun.sleep(10)
    }
  }
  const full = () => new DOMException('full', 'QuotaExceededError')

  async function playing(storage: MemorySavedMatches, ready = () => storage.copy !== null) {
    const saver = new GreMatchSaver(storage)
    const take = mock(async () => copy)
    saver.sourceAttached(config)
    saver.copyWith(take, true)
    await until(ready)
    await saver.settled()
    return { saver, take }
  }

  it('gives its room to a move that does not fit, and is the last of that match', async () => {
    const storage = new MemorySavedMatches()
    const append = storage.append.bind(storage)
    storage.append = async (...args) => {
      if (storage.copy) {
        throw full()
      }
      await append(...args)
    }
    const { saver, take } = await playing(storage)
    const moves = [await move(2), await move(3)]
    moves.forEach((bytes) => saver.framesSent(bytes))
    await saver.settled()
    expect((await storage.load())?.inputs).toEqual(moves)
    expect(storage.copy).toBeNull()
    expect(await isSaveShort(storage, 'attempt-1')).toBe(false)
    const turn = { gameStateMessage: { turnInfo: { turnNumber: 2 } } } as GREToClientMessage
    saver.framesFolded([turn], true)
    await calm()
    expect(take).toHaveBeenCalledTimes(1)
    expect(copiesOver('stats-attempt-1')).toBe(true)
  })

  it('gives a retained image’s room to a move after recovery, without a copier', async () => {
    const storage = new MemorySavedMatches()
    const saver = new GreMatchSaver(storage)
    saver.sourceAttached(config)
    await saver.settled()
    await storage.saveCopy(config.attemptId, await copies.packCopy(copy))
    copies.endCopies('stats-attempt-1', 'too-slow')
    const append = storage.append.bind(storage)
    storage.append = async (...args) => {
      if (storage.copy) {
        throw full()
      }
      await append(...args)
    }
    const input = await move(2)
    saver.framesSent(input)
    await saver.settled()
    expect((await storage.load())?.inputs).toEqual([input])
    expect(storage.copy).toBeNull()
    expect(await isSaveShort(storage, config.attemptId)).toBe(false)
    expect(copies.copyLoadBlocked('stats-attempt-1')).toBe(true)
  })

  it('commits a recovered game without its last image when the promotion runs out of room', async () => {
    const storage = new MemorySavedMatches()
    const saver = new GreMatchSaver(storage)
    saver.sourceAttached(config)
    await saver.settled()
    const original = (await storage.load())!
    await storage.saveCopy(config.attemptId, await copies.packCopy(copy))
    const promote = spyOn(storage, 'promote').mockRejectedValueOnce(full())
    const collector = new BrowserReplayCollector(config)
    const input = Uint8Array.from(await move(2))
    collector.outgoing(input)
    const destination = { ...config, attemptId: 'new-writer', replayAttemptId: config.attemptId }
    await commitRebuiltSave(
      storage,
      destination,
      { collector, checkpoint: null, history: [], batches: [], frames: new FrameChain() },
      original,
      new AbortController().signal,
      true,
    )
    expect(promote).toHaveBeenCalledTimes(2)
    expect(await storage.load()).toMatchObject({
      attemptId: destination.attemptId,
      inputs: [input],
    })
    expect(storage.copy).toBeNull()
    expect(copies.copyLoadBlocked('stats-attempt-1')).toBe(true)
  })

  it('marks the save as short when the move does not fit without it either', async () => {
    const resume = spyOn(analytics, 'trackGameResume').mockImplementation(() => {})
    spies.push(resume)
    const storage = new MemorySavedMatches()
    const { saver } = await playing(storage)
    storage.append = () => Promise.reject(full())
    saver.framesSent(await move(2))
    await saver.settled()
    expect(storage.copy).toBeNull()
    expect(await isSaveShort(storage, 'attempt-1')).toBe(true)
    expect(resume).toHaveBeenCalledWith('save-failed', expect.anything(), expect.anything())
  })

  it('drops a copy still being packed when a move needs the room', async () => {
    const pack = copies.packCopy
    let packed: (() => void) | undefined
    spies.push(
      spyOn(copies, 'packCopy').mockImplementation(async (made) => {
        await new Promise<void>((resolve) => (packed = resolve))
        return pack(made)
      }),
    )
    const storage = new MemorySavedMatches()
    const { saver } = await playing(storage, () => packed !== undefined)
    spyOn(storage, 'append').mockRejectedValueOnce(full())
    const bytes = await move(2)
    saver.framesSent(bytes)
    await saver.settled()
    packed!()
    await calm()
    await saver.settled()
    expect((await storage.load())?.inputs).toEqual([bytes])
    expect(storage.copy).toBeNull()
    expect(copiesOver('stats-attempt-1')).toBe(true)
  })

  it('marks the save as short only once it lacks a move', async () => {
    spies.push(spyOn(analytics, 'trackGameResume').mockImplementation(() => {}))
    const storage = new MemorySavedMatches()
    const saver = new GreMatchSaver(storage)
    saver.sourceAttached(config)
    saver.framesFolded([request])
    await saver.settled()
    storage.update = () => Promise.reject(full())
    const answer = await buildGreWrapper({ type: 15, gameStateId: 4, respId: 5 })
    saver.framesSent(answer)
    await saver.settled()
    expect((await storage.load())?.inputs).toEqual([answer])
    expect(await isSaveShort(storage, 'attempt-1')).toBe(false)
    saver.framesSent(await move(6))
    expect(await isSaveShort(storage, 'attempt-1')).toBe(true)
  })

  it('never keeps a move waiting while it is written', async () => {
    const storage = new MemorySavedMatches()
    let writing = false
    storage.saveCopy = (_attempt: string, _copy: unknown, signal?: AbortSignal) =>
      new Promise<void>((_, reject) => {
        writing = true
        signal?.addEventListener('abort', () => reject(signal.reason as Error))
      })
    const saver = new GreMatchSaver(storage)
    saver.sourceAttached(config)
    saver.copyWith(async () => copy, true)
    await until(() => writing)
    const bytes = await move(2)
    saver.framesSent(bytes)
    await saver.settled()
    expect((await storage.load())?.inputs).toEqual([bytes])
    expect(copiesOver('stats-attempt-1')).toBe(false)
  })

  it('keeps inputs sent during a slow capture and its packing and cancels its write for a move', async () => {
    const storage = new MemorySavedMatches()
    const saver = new GreMatchSaver(storage)
    const clock = spyOn(performance, 'now')
    const take = Promise.withResolvers<typeof copy>()
    const packing = Promise.withResolvers<void>()
    const pack = Promise.withResolvers<void>()
    const writing = Promise.withResolvers<void>()
    const packCopy = copies.packCopy
    spies.push(
      clock,
      spyOn(copies, 'packCopy').mockImplementation(async (image) => {
        packing.resolve()
        await pack.promise
        return packCopy(image)
      }),
    )
    storage.saveCopy = (_attempt, _copy, signal?: AbortSignal) =>
      new Promise<void>((_, reject) => {
        signal!.addEventListener('abort', () => reject(signal!.reason as Error))
        writing.resolve()
      })
    const started = Promise.withResolvers<void>()
    saver.sourceAttached(config)
    saver.copyWith(() => {
      started.resolve()
      return take.promise
    }, true)
    const moves = await Promise.all([2, 3, 4].map(move))
    await started.promise
    saver.framesSent(moves[0]!)
    await saver.settled()
    clock.mockReturnValue(performance.now() + 3_001)
    take.resolve(copy)
    await packing.promise
    saver.framesSent(moves[1]!)
    await saver.settled()
    expect((await storage.load())?.inputs).toEqual(moves.slice(0, 2))
    pack.resolve()
    await writing.promise
    saver.framesSent(moves[2]!)
    await saver.settled()
    expect((await storage.load())?.inputs).toEqual(moves)
    expect(storage.copy).toBeNull()
    expect(copiesOver('stats-attempt-1')).toBe(true)
  })
})
