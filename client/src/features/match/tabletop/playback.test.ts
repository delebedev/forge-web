import { afterEach, beforeEach, expect, jest, test } from 'bun:test'
import { midgameBoard } from '../catalogue/fixtures'
import type { MotionFrame } from './motion'
import { createPlayback } from './playback'
import { project, type Scene } from './projection'

const page = { document: { hidden: false }, window: globalThis }
const before = new Map<string, PropertyDescriptor | undefined>()

beforeEach(() => {
  for (const [name, value] of Object.entries(page)) {
    before.set(name, Object.getOwnPropertyDescriptor(globalThis, name))
    Object.defineProperty(globalThis, name, { configurable: true, value })
  }
})

afterEach(() => {
  for (const [name, descriptor] of before) {
    if (descriptor) {
      Object.defineProperty(globalThis, name, descriptor)
    } else {
      Reflect.deleteProperty(globalThis, name)
    }
  }
})

const motion = {
  timing: { land: 100 },
  strikes: [],
  transfers: [],
  payments: [],
  resolving: [],
  hits: [],
  chances: [],
  cues: [],
} as unknown as MotionFrame

/** A playback on a board where an opponent, `rival`, has only `land` in play. */
function table() {
  const said: (string | undefined)[] = []
  const playback = createPlayback(
    { inert: false, parentElement: { dataset: {} } } as unknown as HTMLElement,
    {
      announce: (_kind?: string, label?: string) => said.push(label),
      sync() {},
      animate() {},
      reset() {},
    } as unknown as Parameters<typeof createPlayback>[1],
    { play() {}, stop() {} } as unknown as Parameters<typeof createPlayback>[2],
    () => {},
    { matches: false } as MediaQueryList,
    () => {},
  )
  const base = project(midgameBoard(), 'watch', '')
  const card = base.enemyLands[0]!
  const show = (land: string | null, scene: Partial<Scene> = {}) => {
    playback.stage({ ...motion })
    playback.present({
      ...base,
      enemyLands: land
        ? [{ ...card, name: land, view: { ...card.view, detailsPending: land === 'Card' } }]
        : [],
      stack: [],
      links: [],
      rival: 'Ben',
      busy: true,
      ...scene,
    })
  }
  return { said, playback, show }
}

test('a land announced before its name has loaded is named once it has', () => {
  const { said, playback, show } = table()
  show(null)
  show('Card')
  // The turn has passed on by then, and the caption still says who played it.
  show('Swamp', { rival: 'Cat' })
  expect(said).toEqual(['Ben plays Card', 'Ben plays Swamp'])
  playback.reset()
})

test('the recap says a name that loaded after the caption had gone', () => {
  jest.useFakeTimers()
  try {
    const { said, playback, show } = table()
    show(null)
    show('Card')
    jest.advanceTimersByTime(500)
    show('Swamp', { busy: false })
    expect(said).toEqual(['Ben plays Card', undefined])
    playback.replay()
    jest.advanceTimersByTime(300)
    expect(said.at(-1)).toBe('Ben plays Swamp')
    playback.reset()
  } finally {
    jest.useRealTimers()
  }
})
