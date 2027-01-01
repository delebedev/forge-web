import { afterEach, beforeEach, expect, jest, test } from 'bun:test'
import { BOARD_VIEW_DEFAULTS } from '@features/match/board/board-view'
import { midgameBoard } from '../catalogue/fixtures'
import { createTable } from './engine'
import type { MotionFrame } from './motion'
import { createPlayback, recapControl, type RecapNotice } from './playback'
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
  const notices: (RecapNotice | null)[] = []
  const anchors: (DOMRect | undefined)[] = []
  const drawn: Scene[] = []
  const buttonBounds = { width: 144, height: 38, top: 840, left: 1250 } as DOMRect
  let stackVisible = false
  const button = {
    setAttribute() {},
    getBoundingClientRect: () => (stackVisible ? { width: 0 } : buttonBounds),
  } as unknown as HTMLElement
  const notify = recapControl(
    button,
    false,
    () => true,
    (notice, anchor) => {
      notices.push(notice)
      anchors.push(anchor)
    },
  )
  const playback = createPlayback(
    { inert: false, parentElement: { dataset: {} } } as unknown as HTMLElement,
    {
      announce: (_kind?: string, label?: string) => said.push(label),
      sync: (scene: Scene) => {
        stackVisible = scene.stack.length > 0
      },
      animate() {},
      reset() {
        stackVisible = false
      },
    } as unknown as Parameters<typeof createPlayback>[1],
    { play() {}, stop() {} } as unknown as Parameters<typeof createPlayback>[2],
    (scene) => drawn.push(scene),
    { matches: false } as MediaQueryList,
    notify,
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
  return { said, notices, anchors, buttonBounds, drawn, playback, show }
}

test.each([
  ['live', {}],
  ['replay', { replay: true }],
  ['spectator', { spectator: true }],
] as const)('%s boards only announce a cast and turn changes in live play', (mode, frame) => {
  jest.useFakeTimers()
  try {
    const { said, playback, drawn } = table()
    const renderer = createTable()
    const cast = midgameBoard()
    const before = { ...cast, stack: [], stackCount: 0 }
    const publish = (board: typeof cast) => {
      playback.stage({ ...motion })
      playback.present(renderer.update({ board, view: BOARD_VIEW_DEFAULTS, ...frame }))
      jest.runAllTimers()
    }
    publish(before)
    publish(cast)
    publish({ ...before, turnNumber: 7, activeSeatId: before.opponentSeatId })
    publish({ ...before, turnNumber: 8, activeSeatId: before.viewerSeatId })
    expect(drawn.map((scene) => scene.turn)).toEqual([6, 6, 7, 8])
    expect(said).toEqual(
      mode === 'live'
        ? [
            'Opponent casts Opt',
            undefined,
            'Opponent’s turn · 7',
            undefined,
            'Your turn · 8',
            undefined,
          ]
        : [],
    )
    playback.reset()
  } finally {
    jest.useRealTimers()
  }
})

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

test('the recap keeps its exit in place and reports each painted position until play resumes', () => {
  jest.useFakeTimers()
  try {
    const { notices, anchors, buttonBounds, drawn, playback, show } = table()
    const older = { turn: 4, myTurn: false, turnTitle: 'Ben’s turn', phaseName: 'Main2', step: '' }
    const newer = { turn: 5, myTurn: true, turnTitle: 'Your turn', phaseName: 'Main1', step: '' }
    const stack = project(midgameBoard(), 'priority', '').stack
    show(null, { ...older, busy: false, stack })
    show('Swamp', { ...older, phaseName: 'Ending', step: 'End' })
    show('Swamp', { ...newer, busy: false, decisionKey: 'current' })

    playback.replay()
    expect(notices.at(-1)).toEqual({
      label: 'Stop replay',
      position: { ...older, promptKind: undefined },
    })
    expect(anchors.at(-1)).toBe(buttonBounds)
    expect(drawn.at(-1)).toMatchObject(older)

    jest.advanceTimersByTime(180)
    expect(notices.at(-1)).toMatchObject({
      label: 'Stop replay',
      position: { turn: 4, phaseName: 'Ending', step: 'End' },
    })
    expect(anchors.at(-1)).toBe(buttonBounds)
    expect(drawn.at(-1)).toMatchObject({ turn: 4, phaseName: 'Ending', step: 'End' })

    // A later publication of the same decision stays behind the clip.
    show('Swamp', { ...newer, busy: false, decisionKey: 'current', human: 12 })
    expect(drawn.at(-1)?.turn).toBe(4)
    playback.replay()
    expect(notices.at(-1)).toEqual({ label: 'Replay resolution' })
    expect(drawn.at(-1)).toMatchObject({ ...newer, human: 12 })

    playback.replay()
    jest.runAllTimers()
    expect(notices.at(-1)?.label).toBe('Replay resolution')
    expect(drawn.at(-1)).toMatchObject({ ...newer, human: 12 })

    playback.replay()
    show('Swamp', { ...newer, busy: false, decisionKey: 'successor', phaseName: 'Combat' })
    expect(playback.replaying).toBe(false)
    expect(notices.at(-1)?.label).not.toBe('Stop replay')
    expect(drawn.at(-1)).toMatchObject({ turn: 5, phaseName: 'Combat' })
    playback.reset()
  } finally {
    jest.useRealTimers()
  }
})
