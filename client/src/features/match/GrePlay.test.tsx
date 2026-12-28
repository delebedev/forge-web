import { tableTargetBoard } from './catalogue/table-fixtures'
import { Board } from './tabletop/Board'
import { outcomeBoard } from './catalogue/fixtures'
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { GrePlay } from './GrePlay'

// The match page reads the browser it runs in while it renders.
const stubs = { window: globalThis, location: new URL('https://forge.test/match/1') }
const previous = new Map<string, PropertyDescriptor | undefined>()
beforeAll(() => {
  for (const [key, value] of Object.entries(stubs)) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    Object.defineProperty(globalThis, key, { configurable: true, value })
  }
})
afterAll(() => {
  for (const [key, descriptor] of previous) {
    if (descriptor) {
      Object.defineProperty(globalThis, key, descriptor)
    } else {
      Reflect.deleteProperty(globalThis, key)
    }
  }
})

test('the engine is ready before its first board: the start still says what it waits for', () => {
  const html = renderToStaticMarkup(
    <GrePlay browserPhase="active" browserStatus="Starting the match…" onBackToPlay={() => {}} />,
  )
  expect(html).toContain('Preparing your opening hand…')
  expect(html).toContain('Cancel')
})

test('the result has a single battlefield action and keeps the fallback without history', () => {
  const board = outcomeBoard()
  const solo = renderToStaticMarkup(
    <Board board={board} interactive onHistory={() => {}} timeline={<nav />} />,
  )
  expect(solo.match(/Review game/g)).toHaveLength(1)
  expect(solo).not.toContain('View battlefield')
  const ordinary = renderToStaticMarkup(<Board board={board} interactive />)
  expect(ordinary).toContain('View battlefield')
  expect(ordinary).not.toContain('Review game')
})

test('solo review names the active seat and preserves the viewer perspective', () => {
  const board = tableTargetBoard()
  const status = (activeSeatId: number) =>
    renderToStaticMarkup(
      <Board board={{ ...board, activeSeatId }} interactive={false} replay soloReview />,
    )
  expect(status(3)).toContain('Seat 3’s turn')
  expect(status(board.viewerSeatId)).toContain('Your turn')
})
