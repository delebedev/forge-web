import { afterEach, beforeEach, expect, test } from 'bun:test'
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

test('a land announced before its name has loaded is named once it has', () => {
  const said: (string | undefined)[] = []
  const game = { inert: false, parentElement: { dataset: {} } } as unknown as HTMLElement
  const playback = createPlayback(
    game,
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
  const [land] = base.enemyLands
  const board = (enemyLands: Scene['enemyLands']): Scene => ({
    ...base,
    enemyLands,
    stack: [],
    links: [],
    phase: 'watch',
    names: new Map([[land!.controller, 'Ben']]),
  })
  const motion = {
    timing: { land: 100 },
    strikes: [],
    transfers: [],
    payments: [],
    resolving: [],
    hits: [],
    cues: [],
  } as unknown as MotionFrame
  for (const lands of [[], [{ ...land!, name: 'Card' }], [{ ...land!, name: 'Swamp' }]]) {
    playback.stage({ ...motion })
    playback.present(board(lands))
  }
  expect(said).toEqual(['Ben plays Card', 'Ben plays Swamp'])
  playback.reset()
})
