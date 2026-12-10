import { expect, it } from 'bun:test'
import { AttemptVisibility } from './page-visibility'

function fakePage(hidden = false) {
  const state = { hidden, now: 0, listener: () => {} }
  const set = (next: boolean, at: number) => {
    state.now = at
    state.hidden = next
    state.listener()
  }
  const visibility = new AttemptVisibility({
    hidden: () => state.hidden,
    now: () => state.now,
    onChange: (listener) => void (state.listener = listener),
  })
  return { state, set, visibility }
}

it('sums hidden time across hides, including a hide still open', () => {
  const { state, set, visibility } = fakePage()
  expect(visibility.snapshot()).toEqual({ hiddenMs: 0, hidden: false })
  set(true, 1_000)
  set(false, 4_000)
  set(true, 10_000)
  state.now = 12_500
  expect(visibility.snapshot()).toEqual({ hiddenMs: 5_500, hidden: true })
})

it('starts each attempt from zero, counting from now when the page is already hidden', () => {
  const { state, set, visibility } = fakePage()
  set(true, 1_000)
  set(false, 2_000)
  set(true, 3_000)
  state.now = 5_000
  visibility.reset()
  state.now = 6_000
  expect(visibility.snapshot()).toEqual({ hiddenMs: 1_000, hidden: true })
  set(false, 7_000)
  expect(visibility.snapshot()).toEqual({ hiddenMs: 2_000, hidden: false })
})

it('counts a page hidden when measuring began', () => {
  const { state, visibility } = fakePage(true)
  state.now = 300
  expect(visibility.snapshot()).toEqual({ hiddenMs: 300, hidden: true })
})

it('tells listeners each time the page becomes hidden, until they stop listening', () => {
  const { set, visibility } = fakePage()
  let hides = 0
  const stop = visibility.onHidden(() => (hides += 1))
  set(true, 1_000)
  set(true, 1_500)
  set(false, 2_000)
  set(true, 3_000)
  stop()
  set(false, 4_000)
  set(true, 5_000)
  expect(hides).toBe(2)
})
