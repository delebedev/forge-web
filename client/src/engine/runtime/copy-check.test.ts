import { afterEach, beforeEach, expect, it, mock, spyOn } from 'bun:test'
import * as analytics from '@shared/observability/copy-check-analytics'
import { buildGreWrapper } from '@engine/wire/gre-proto'
import type { TapeEvent } from '@engine/worker/engine-tape'
import * as runtime from '../worker/browser-runtime'
import { checkLastCopy, stopCopyCheck } from './copy-check'
import { packCopy } from './match-copies'
import type { GreStartConfig } from './start'

const config = {
  execution: 'browser',
  attemptId: 'attempt-1',
  matchId: 'match-1',
  gameType: 'constructed',
  engineBuild: 'engine-a',
} as GreStartConfig
const sent = async (respId: number, random: number): Promise<TapeEvent> => ({
  sent: await buildGreWrapper({ type: 15, gameStateId: random, respId }),
  random,
})
const before = [await sent(1, 10), await sent(2, 20)]
/** An answer, then one message that answers nothing. */
const played = [...before, await sent(3, 30), await sent(0, 40)]

let spies: { mockRestore(): void }[] = []
let told: analytics.CopyCheck[] = []
beforeEach(() => {
  told = []
  spies = [
    spyOn(analytics, 'trackCopyCheck').mockImplementation((_, check) => void told.push(check)),
    spyOn(runtime, 'deviceClass').mockReturnValue('desktop'),
  ]
})
afterEach(() => spies.forEach((spy) => spy.mockRestore()))

/** An engine that goes on from the copy with its random stream at `randoms`, one for each input. */
function engine(randoms: number[], end = 50) {
  const taken: TapeEvent[] = [...before]
  return {
    restoreMatch: mock(async () => ({ matchId: 'match-1', source: {} as never })),
    sendAndWait: mock(async (_: unknown, bytes: Uint8Array) => {
      const random = randoms.shift()
      taken.push({ sent: bytes, random })
      return random
    }),
    liveAiClock: async () => false,
    stand: async () => ({ tape: taken, random: end }),
    dispose: mock(() => {}),
  }
}

async function check(second: ReturnType<typeof engine>, copied = before, restMs = 0) {
  const copy = packCopy({
    engineBuild: 'engine-a',
    image: new Uint8Array([7]),
    tape: copied,
    random: 25,
  })
  const open = mock(() => second)
  const done = checkLastCopy(
    {
      config,
      matchId: 'match-1',
      copy,
      end: Promise.resolve({ tape: played, random: 50 }),
      aiCuts: [],
      open,
    },
    restMs,
  )
  return { done, open }
}

it('plays the later inputs on the copy and says that the game ended the same', async () => {
  const second = engine([30, 40])
  await (
    await check(second)
  ).done
  expect(told).toMatchObject([{ outcome: 'same', inputs: 2, copyBytes: expect.any(Number) }])
  expect(second.dispose).toHaveBeenCalled()
})

it('says what went otherwise', async () => {
  await (
    await check(engine([31, 40]))
  ).done
  await (
    await check(engine([30, 40], 51))
  ).done
  expect(told).toMatchObject([
    { outcome: 'different', part: 'random' },
    { outcome: 'different', part: 'random' },
  ])
})

it('blames no copy for a message that came in the middle of a computer turn', async () => {
  await (
    await check(engine([30, 41], 51))
  ).done
  expect(told).toMatchObject([{ outcome: 'failed', reason: 'input-timing' }])
})

it('ends at once, and once, when a game starts', async () => {
  const second = engine([30, 40])
  second.restoreMatch.mockImplementation(() => new Promise<never>(() => {}))
  const { done, open } = await check(second)
  while (!open.mock.calls.length) {
    await Bun.sleep(1)
  }
  stopCopyCheck('next-game')
  expect(second.dispose).toHaveBeenCalled()
  await done
  expect(told).toMatchObject([{ outcome: 'skipped', reason: 'next-game' }])
})

it('starts no engine where it proves nothing or memory is short', async () => {
  const late = await check(engine([]), played)
  await late.done
  spies.push(spyOn(runtime, 'deviceClass').mockReturnValue('tablet'))
  const tablet = await check(engine([]))
  await tablet.done
  expect(late.open).not.toHaveBeenCalled()
  expect(tablet.open).not.toHaveBeenCalled()
  expect(told.map(({ reason }) => reason)).toEqual(['nothing-after', 'device'])
})
