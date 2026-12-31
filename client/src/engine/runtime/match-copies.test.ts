import { afterEach, expect, it, mock } from 'bun:test'
import type { EngineCopy } from '@engine/worker/engine-tape'
import { MatchCopier, packCopy, unpackCopy } from './match-copies'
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

it('opens a copy only for the match and the engine that made it', async () => {
  const packed = await packCopy(copy)
  expect(await unpackCopy(packed, saved([bytes(1), bytes(2, 3), bytes(4)]))).toEqual(copy)
  expect(await unpackCopy(packed, saved([bytes(1), bytes(2, 3)], 'engine-b'))).toBeNull()
  // Inputs the save does not hold, or holds otherwise.
  expect(await unpackCopy(packed, saved([bytes(1)]))).toBeNull()
  expect(await unpackCopy(packed, saved([bytes(1), bytes(2, 4)]))).toBeNull()
})

it('refuses a copy that changed on disk', async () => {
  const packed = await packCopy(copy)
  const match = saved([bytes(1), bytes(2, 3)])
  for (const part of ['image', 'tape'] as const) {
    const changed = packed[part].slice()
    changed[changed.length >> 1]! ^= 1
    expect(await unpackCopy({ ...packed, [part]: changed }, match)).toBeNull()
    expect(await unpackCopy({ ...packed, [part]: packed[part].slice(0, -9) }, match)).toBeNull()
  }
})

const copiers: MatchCopier[] = []
afterEach(() => copiers.splice(0).forEach((copier) => copier.stop()))
const calm = () => new Promise((resolve) => setTimeout(resolve, 350))

function copier(
  take: () => Promise<EngineCopy | { refused: string }>,
  keep = mock(async () => {}),
) {
  const made = new MatchCopier(take, keep)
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
})
