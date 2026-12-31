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
  endCopies,
  MatchCopier,
  packCopy,
  unpackCopy,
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

it('copies a match whose gate is on, by the answer it started with, and no friends’ game yet', () => {
  const on = new GateAnswers<GateName>(new Map([['match_copies', { on: true, sent: 'on' }]]))
  const page = spyOn(featureGates, 'isOn').mockReturnValue(true)
  const game = spyOn(featureGates, 'forGame').mockImplementation((id) =>
    id === 'stats-a' ? on : new GateAnswers(),
  )
  const match = (attemptId: string, more = {}) =>
    ({ attemptId, ...more }) as unknown as GreStartConfig
  try {
    expect(copiesMatch(match('a'))).toBe(true)
    expect(copiesMatch(match('a', { privateMatch: true }))).toBe(false)
    // Stopped as this game started, while the page still has it.
    expect(copiesMatch(match('b'))).toBe(false)
    // A deck check, before there is a game.
    expect(copiesMatch()).toBe(true)
    page.mockReturnValue(false)
    expect(copiesMatch()).toBe(false)
  } finally {
    page.mockRestore()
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
) {
  const made = new MatchCopier('match-a', take, keep)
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
  localStore.removeItem('forge:gre:copying')
})

it('tries the next decision after a refusal, and stops once a copy cannot be kept', async () => {
  const answers = [{ refused: 'busy' }, copy, copy]
  const take = mock(async () => answers.shift()!)
  const { made, keep } = copier(
    take,
    mock(async () => {
      throw new DOMException('full', 'QuotaExceededError')
    }),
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
  expect(copiesOver('match-a')).toBe(true)
  expect(copyCutShort('match-a')).toBe(false)
  localStore.removeItem('forge:gre:copying')
})

it('leaves the end of copies standing when a copy under way finishes after it', async () => {
  let end = (_: EngineCopy): void => {}
  const { made } = copier(() => new Promise((resolve) => (end = resolve)))
  made.received(1, true)
  await calm()
  made.stop()
  endCopies('match-a')
  end(copy)
  await calm()
  expect(copiesOver('match-a')).toBe(true)
  localStore.removeItem('forge:gre:copying')
})
