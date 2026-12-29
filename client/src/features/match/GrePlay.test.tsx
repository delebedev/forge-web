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
  const html = renderToStaticMarkup(<GrePlay browserPhase="active" onBackToPlay={() => {}} />)
  expect(html).toContain('Starting game')
  expect(html).not.toContain('aria-valuenow')
  expect(html).toContain('Cancel')
})

test('a solo start shows the selected playmat without the battlefield or its controls', () => {
  for (const browserPhase of ['idle', 'preparing', 'active'] as const) {
    const html = renderToStaticMarkup(
      <GrePlay
        initialConfig={{ execution: 'browser', gameType: 'commander', attemptId: 'start' }}
        browserPhase={browserPhase}
        onBackToPlay={() => {}}
      />,
    )
    expect(html).toContain('data-playmat=')
    expect(html).not.toContain('aria-label="Battlefield"')
    expect(html).not.toContain('Board options')
    if (browserPhase !== 'idle') {
      expect(html).toContain('Cancel')
    }
  }
})

test('puzzles and recovery also start on a bare playmat', () => {
  for (const browserPhase of ['preparing', 'active', 'recovering'] as const) {
    const html = renderToStaticMarkup(
      <GrePlay
        initialConfig={{ execution: 'browser', gameType: 'puzzle', challengeId: 'puzzle' }}
        browserPhase={browserPhase}
      />,
    )
    expect(html).toContain('data-playmat=')
    expect(html).not.toContain('Battlefield')
    expect(html).toContain(browserPhase === 'recovering' ? 'Resuming game' : 'Opening puzzle')
  }
})

test('a private table keeps its options available before the deal', () => {
  const html = renderToStaticMarkup(
    <GrePlay browserPhase="active" privateTable={{ controls: <button>Leave table</button> }} />,
  )
  expect(html).toContain('data-playmat=')
  expect(html).toContain('Board options')
  expect(html).not.toContain('Battlefield')
})

test('a private table without controls still owns its loading feedback', () => {
  const html = renderToStaticMarkup(<GrePlay browserPhase="active" privateTable={{}} />)
  expect(html).toContain('data-playmat=')
  expect(html).not.toContain('Board options')
  expect(html).not.toContain('Starting game')
})

test('only the detail and bar change when the rules finish loading', () => {
  for (const progress of [{ kind: 'rules' as const, done: 58, total: 100 }, undefined]) {
    const html = renderToStaticMarkup(
      <GrePlay browserPhase="preparing" browserProgress={progress} onBackToPlay={() => {}} />,
    )
    expect(html).toContain('Starting game')
    expect(html).toContain('role="progressbar"')
    expect(html).toContain('Cancel')
    expect(html.includes('aria-valuenow="58"')).toBe(!!progress)
    expect(html.includes('Loading rules · 58%')).toBe(!!progress)
  }
})

test('fetching the puzzle and starting the engine share the same loading screen', () => {
  const render = (opening: boolean) =>
    renderToStaticMarkup(
      <GrePlay
        browserPhase={opening ? 'opening-puzzle' : 'preparing'}
        initialConfig={opening ? null : { gameType: 'puzzle' }}
        showHeader={false}
        showDeckConfig={false}
        onBackToPlay={() => {}}
      />,
    )
  expect(render(true)).toContain('Opening puzzle')
  expect(render(true)).toContain('Cancel')
  expect(render(true)).toBe(render(false))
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
