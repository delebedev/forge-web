import { afterEach, expect, it, mock, spyOn } from 'bun:test'
import { localStore } from '@shared/browser-storage'
import type { GateName } from '@contract/feature-gates'
import { featureGates, GateAnswers } from '@shared/release/feature-gates'
import type { GreStartConfig } from './start'
import type { EngineCopy } from '@engine/worker/engine-tape'
import {
  copiesMatch,
  copiesOver,
  copyCutShort,
  copyFields,
  countCopiesOver,
  endCopies,
  MatchCopier,
  packCopy,
  unpackCopy,
  whileLoadingCopy,
} from './match-copies'
import type { SavedMatch } from './saved-match'

const bytes = (...values: number[]) => new Uint8Array(values)
const copy: EngineCopy = {
  engineBuild: 'engine-a',
  image: new Uint8Array(5000).map((_, index) => index % 7),
  tape: [{ sent: bytes(1), random: 0 }, { frame: bytes(9) }, { sent: bytes(2, 3), random: 4 }],
  random: 6,
}
const saved = (inputs: Uint8Array[], engineBuild = 'engine-a') =>
  ({ config: { engineBuild }, inputs }) as unknown as SavedMatch

it('the solo copier respects the gate at game start and leaves private games to their host', () => {
  const on = new GateAnswers<GateName>(new Map([['match_copies_3', { on: true, sent: 'on' }]]))
  const next = spyOn(featureGates, 'nextGame').mockReturnValue(on)
  const game = spyOn(featureGates, 'forGame').mockImplementation((id) =>
    id === 'stats-a' ? on : new GateAnswers(),
  )
  const match = (attemptId: string, more = {}) =>
    ({ attemptId, ...more }) as unknown as GreStartConfig
  try {
    expect(copiesMatch(match('a'))).toBe(true)
    expect(copiesMatch(match('a', { privateMatch: true }))).toBe(false)
    // Stopped as this game started, while the next one would have it.
    expect(copiesMatch(match('b'))).toBe(false)
    // A deck check, before there is a game.
    expect(copiesMatch()).toBe(true)
    next.mockReturnValue(new GateAnswers())
    expect(copiesMatch()).toBe(false)
  } finally {
    next.mockRestore()
    game.mockRestore()
  }
})

it('opens a copy only for the match and the engine that made it', async () => {
  const packed = await packCopy(copy)
  expect(await unpackCopy(packed, saved([bytes(1), bytes(2, 3), bytes(4)]))).toEqual(copy)
  expect(await unpackCopy(packed, saved([bytes(1), bytes(2, 3)], 'engine-b'))).toBe('other-engine')
  // Inputs the save does not hold, or holds otherwise.
  expect(await unpackCopy(packed, saved([bytes(1)]))).toBe('inputs-differ')
  expect(await unpackCopy(packed, saved([bytes(1), bytes(2, 4)]))).toBe('inputs-differ')
})

it('refuses a copy that changed on disk', async () => {
  const packed = await packCopy(copy)
  const match = saved([bytes(1), bytes(2, 3)])
  for (const part of ['image', 'tape'] as const) {
    const changed = packed[part].slice()
    changed[changed.length >> 1]! ^= 1
    expect(await unpackCopy({ ...packed, [part]: changed }, match)).toBe('damaged')
    expect(await unpackCopy({ ...packed, [part]: packed[part].slice(0, -9) }, match)).toBe(
      'damaged',
    )
  }
})

const copiers: MatchCopier[] = []
afterEach(() => copiers.splice(0).forEach((copier) => copier.stop()))
const calm = () => new Promise((resolve) => setTimeout(resolve, 350))

function copier(
  take: () => Promise<EngineCopy | { refused: string }>,
  keep = mock(async () => {}),
  game = 'match-a',
) {
  const made = new MatchCopier(game, take, keep)
  copiers.push(made)
  return { made, keep }
}

it('copies once a turn, when nothing moved for a while at a decision', async () => {
  const take = mock(async () => copy)
  const { made, keep } = copier(take)
  made.received(1, false)
  await calm()
  expect(take).not.toHaveBeenCalled()
  made.received(1, true)
  made.sent()
  await calm()
  expect(take).not.toHaveBeenCalled()
  made.received(1, true)
  await calm()
  made.sent()
  made.received(1, true)
  await calm()
  expect(keep).toHaveBeenCalledTimes(1)
  made.sent()
  made.received(2, true)
  await calm()
  expect(keep).toHaveBeenCalledTimes(2)
})

it('leaves a mark only when the engine or the page dies over a copy', async () => {
  let end = (_: EngineCopy | Error): void => {}
  const { made } = copier(
    () =>
      new Promise((resolve, reject) => {
        end = (how) => (how instanceof Error ? reject(how) : resolve(how))
      }),
  )
  made.received(1, true)
  await calm()
  // What the next page finds if this one is killed now.
  expect(copiesOver('match-a')).toBe(true)
  expect(copyCutShort('match-a')).toBe(true)
  expect(copiesOver('match-b')).toBe(false)
  end(copy)
  await calm()
  expect(copiesOver('match-a')).toBe(false)
  made.sent()
  made.received(2, true)
  await calm()
  end(new Error('The engine died'))
  await calm()
  expect(copiesOver('match-a')).toBe(true)
  expect(copyCutShort('match-a')).toBe(true)
  localStore.removeItem('forge:gre:copying:solo')
})

it('tries the next decision after a refusal, and stops once a copy cannot be kept', async () => {
  const answers = [{ refused: 'busy' }, copy, copy]
  const take = mock(async () => answers.shift()!)
  const { made, keep } = copier(
    take,
    mock(async () => {
      throw new DOMException('full', 'QuotaExceededError')
    }),
    'match-r',
  )
  made.received(1, true)
  await calm()
  expect(keep).not.toHaveBeenCalled()
  for (const turn of [1, 2]) {
    made.sent()
    made.received(turn, true)
    await calm()
  }
  expect(take).toHaveBeenCalledTimes(2)
  expect(keep).toHaveBeenCalledTimes(1)
  // Nothing died: the page only has no room.
  expect(copiesOver('match-r')).toBe(true)
  expect(copyCutShort('match-r')).toBe(false)
  expect(copyFields('match-r')).toMatchObject({
    copies: 1,
    copies_refused: 1,
    copy_refusal: 'busy',
    copies_ended: 'not-kept',
    device_class: 'desktop',
  })
  expect(copyFields('match-a')).toEqual({})
  localStore.removeItem('forge:gre:copying:solo')
})

it('tells of a pause, of an answer that waited for it, and of copies that ended on an earlier page', async () => {
  const { made } = copier(
    async () => {
      setTimeout(() => made.sent(), 10)
      await new Promise((resolve) => setTimeout(resolve, 30))
      return copy
    },
    undefined,
    'match-c',
  )
  made.received(4, true)
  await calm()
  await calm()
  const { copy_ms, copy_longest_ms, copy_wait_ms, ...rest } = copyFields('match-c') as Record<
    string,
    unknown
  >
  expect(rest).toEqual({
    copies: 1,
    copies_refused: 0,
    copy_longest_turn: 4,
    copy_waits: 1,
    device_class: 'desktop',
  })
  expect(copy_wait_ms).toBeGreaterThan(0)
  expect(copy_wait_ms).toBeLessThan(copy_ms as number)
  expect(copy_ms).toBeGreaterThanOrEqual(29)
  expect(copy_longest_ms).toBe(copy_ms)
  localStore.setItem('forge:gre:copying', 'match-d')
  countCopiesOver('match-d')
  expect(copyFields('match-d')).toMatchObject({ copies: 0, copies_ended: 'page-died' })
  localStore.removeItem('forge:gre:copying')
})

it('leaves the end of copies standing when a copy under way finishes after it', async () => {
  let end = (_: EngineCopy): void => {}
  const { made } = copier(() => new Promise((resolve) => (end = resolve)))
  made.received(1, true)
  await calm()
  made.stop()
  endCopies('match-a', 'not-kept')
  end(copy)
  await calm()
  expect(copiesOver('match-a')).toBe(true)
  localStore.removeItem('forge:gre:copying:solo')
})

it('keeps the copy that stopped the engine for over 3 seconds and takes no more', async () => {
  const clock = spyOn(performance, 'now')
  try {
    const take = mock(async () => {
      const now = performance.now()
      clock.mockReturnValue(now + 3_001)
      return copy
    })
    const { made, keep } = copier(take, undefined, 'match-slow')
    made.received(1, true)
    await calm()
    made.sent()
    made.received(2, true)
    await calm()
    expect(take).toHaveBeenCalledTimes(1)
    expect(keep).toHaveBeenCalledTimes(1)
    expect(keep).toHaveBeenCalledWith(copy)
    expect(copyFields('match-slow')).toMatchObject({ copies: 1, copies_ended: 'too-slow' })
    // Also for the page that takes the game over.
    expect(copiesOver('match-slow')).toBe(true)
    expect(copyCutShort('match-slow')).toBe(false)
  } finally {
    clock.mockRestore()
    localStore.removeItem('forge:gre:copying:solo')
  }
})

it('marks an image load for the next page and clears the mark on a handled failure', async () => {
  const load = whileLoadingCopy('table-load', async () => {
    expect(copiesOver('table-load', 'table')).toBe(true)
    expect(copiesOver('another-game', 'table')).toBe(false)
    throw new Error('rejected copy')
  })
  expect(await load.catch((error: Error) => error.message)).toBe('rejected copy')
  expect(copiesOver('table-load', 'table')).toBe(false)
})

it('keeps the slow stop across successful and rejected loads, including a page leave', async () => {
  const game = 'table-slow-load'
  endCopies(game, 'too-slow', 'table')
  try {
    await whileLoadingCopy(game, async () => {
      expect(copyCutShort(game, 'table')).toBe(true)
      dispatchEvent(new Event('pagehide'))
      expect(copyCutShort(game, 'table')).toBe(false)
    })
    const failed = whileLoadingCopy(game, async () => {
      throw new Error('rejected')
    })
    expect(await failed.catch((error: Error) => error.message)).toBe('rejected')
    expect(copiesOver(game, 'table')).toBe(true)
    expect(copyCutShort(game, 'table')).toBe(false)
  } finally {
    localStore.removeItem('forge:gre:copying:table')
  }
})

it('keeps the solo and host stops apart, with earlier unsafe markers still blocked', async () => {
  endCopies('solo-slow', 'too-slow')
  localStore.setItem('forge:gre:copying', 'over legacy-game')
  try {
    await whileLoadingCopy('host-copy', async () => {
      expect(copiesOver('solo-slow')).toBe(true)
      expect(copyCutShort('host-copy', 'table')).toBe(true)
    })
    expect(copiesOver('solo-slow')).toBe(true)
    endCopies('host-copy', 'return-failed', 'table')
    expect(copiesOver('solo-slow')).toBe(true)
    expect(copiesOver('host-copy', 'table')).toBe(true)
    expect(copiesOver('legacy-game')).toBe(true)
    expect(copiesOver('legacy-game', 'table')).toBe(true)
  } finally {
    for (const key of ['forge:gre:copying', 'forge:gre:copying:solo', 'forge:gre:copying:table']) {
      localStore.removeItem(key)
    }
  }
})
