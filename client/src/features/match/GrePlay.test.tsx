import { greStore } from '@engine/runtime/gre-store'
import { TablePeopleContext } from './people'
import { tablePeople, tableTargetBoard } from './catalogue/table-fixtures'
import { Board } from './tabletop/Board'
import { outcomeBoard } from './catalogue/fixtures'
import { afterAll, beforeAll, expect, spyOn, test } from 'bun:test'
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

test('an embedded puzzle leaves loading, the objective and options to its host', () => {
  const render = (hosted: boolean) =>
    renderToStaticMarkup(
      <GrePlay
        browserPhase="active"
        initialConfig={{ gameType: 'puzzle', label: 'Open Mana', objective: 'Win this turn' }}
        onEmbedState={hosted ? () => {} : undefined}
      />,
    )
  expect(render(true)).not.toContain('Opening puzzle')
  const snapshot = spyOn(greStore, 'snapshot').mockReturnValue(outcomeBoard())
  try {
    greStore['publish']()
    const hosted = render(true)
    const standalone = render(false)
    for (const label of ['Puzzle objective', 'Board options', 'Report a bug']) {
      expect(hosted).not.toContain(label)
      expect(standalone).toContain(label)
    }
    expect(hosted).toContain('Battlefield')
  } finally {
    snapshot.mockRestore()
    greStore['publish']()
  }
})

test('a game that came back without its last moves says so', () => {
  const render = (short: boolean) =>
    renderToStaticMarkup(<GrePlay browserPhase="active" browserSteppedBack={short} />)
  expect(render(true)).toContain('couldn’t save your latest choices')
  expect(render(false)).not.toContain('Game recovered')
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

test('a start that failed before the first hand keeps only the playmat behind the panel', () => {
  const html = renderToStaticMarkup(
    <GrePlay browserPhase="failed" browserError="The game download didn’t finish." />,
  )
  expect(html).toContain('data-playmat=')
  expect(html).toContain('The game download didn’t finish.')
  expect(html).not.toContain('Board options')
  expect(html).not.toContain('role="progressbar"')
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
    <Board board={board} winHoldMs={0} interactive onHistory={() => {}} timeline={<nav />} />,
  )
  expect(solo.match(/Review game/g)).toHaveLength(1)
  expect(solo).not.toContain('View battlefield')
  const ordinary = renderToStaticMarkup(<Board board={board} winHoldMs={0} interactive />)
  expect(ordinary).toContain('View battlefield')
  expect(ordinary).not.toContain('Review game')
})

test('solo review names the active seat and preserves the viewer perspective', () => {
  const board = tableTargetBoard()
  const status = (activeSeatId: number) =>
    renderToStaticMarkup(
      <Board board={{ ...board, activeSeatId }} interactive={false} replay soloReview />,
    )
  expect(status(3)).toContain('Muldrotha, the Gravetide’s turn')
  expect(renderToStaticMarkup(<Board board={board} interactive={false} replay />)).toContain(
    'Muldrotha, the Gravetide’s turn',
  )
  expect(status(board.viewerSeatId)).toContain('Your turn')
})

test('a table before the deal names the people who are away', () => {
  const html = renderToStaticMarkup(
    <TablePeopleContext value={tablePeople({ away: [2, 3] })}>
      <GrePlay browserPhase="active" privateTable={{}} />
    </TablePeopleContext>,
  )
  expect(html).toContain('Waiting for Ada and Bo to reconnect.')
  expect(html).not.toContain('Board options')
  expect(html).not.toContain('Starting game')
})

test('an exceptional start is announced below the same title, separate from percentages', () => {
  const html = renderToStaticMarkup(
    <GrePlay browserPhase="preparing" browserStatus="Connection interrupted, downloading again…" />,
  )
  expect(html).toContain('Starting game')
  expect(html).toContain('role="status">Connection interrupted, downloading again…')
  const measured = renderToStaticMarkup(
    <GrePlay browserPhase="preparing" browserProgress={{ kind: 'rules', done: 5, total: 10 }} />,
  )
  expect(measured).not.toContain('role="status">Loading rules')
  expect(measured).toContain('aria-valuenow="50"')
})

test('a result or closed connection before the first choice ends loading', () => {
  const empty = greStore.snapshot()
  const snapshot = spyOn(greStore, 'snapshot')
  try {
    for (const board of [
      { ...outcomeBoard(), boardReady: false },
      {
        ...empty,
        boardReady: false,
        connectionClose: { code: 1006, category: 'transient' as const },
      },
    ]) {
      snapshot.mockReturnValue(board)
      greStore['publish']()
      const html = renderToStaticMarkup(<GrePlay browserPhase="active" winHoldMs={0} />)
      expect(html).not.toContain('role="progressbar"')
      expect(html).toContain(board.gameOver ? 'Victory' : 'Battlefield')
    }
  } finally {
    snapshot.mockRestore()
    greStore['publish']()
  }
})

test('a puzzle win holds the last position before showing its own result and actions', () => {
  const board = outcomeBoard()
  const render = (winHoldMs: number, detail: string) =>
    renderToStaticMarkup(
      <Board
        board={board}
        interactive
        winHoldMs={winHoldMs}
        onPlayAgain={() => {}}
        onBackToPlay={() => {}}
        puzzleResult={{
          detail,
          label: 'Daily puzzle',
          actions: <button>Next puzzle</button>,
        }}
      />,
    )
  const held = render(500, 'Lethal damage')
  expect(held).toContain('Show the result')
  expect(held).not.toContain('Next puzzle')
  const result = render(0, 'Lethal damage')
  expect(result).toContain('Solved')
  expect(result).toContain('aria-describedby="match-outcome-detail"')
  expect(result).toContain('Next puzzle')
  expect(result).not.toContain('Play Again')
  expect(result).not.toContain('View battlefield')
  expect(render(0, '')).not.toContain('aria-describedby="match-outcome-detail"')
})

test('only a player waits for a win, and a puzzle miss offers an immediate retry', () => {
  const board = outcomeBoard()
  const render = (interactive: boolean) =>
    renderToStaticMarkup(<Board board={board} interactive={interactive} />)
  expect(render(true)).toContain('Show the result')
  expect(render(false)).not.toContain('Show the result')
  expect(render(false)).not.toContain('match-outcome')
  const lost = {
    ...board,
    outcome: { ...board.outcome!, viewerResult: 'loss' as const, title: 'Defeat' },
  }
  const miss = renderToStaticMarkup(
    <Board
      board={lost}
      interactive
      puzzleResult={{ label: 'Puzzle', detail: '', actions: <button>Retry</button> }}
    />,
  )
  expect(miss).toContain('Not solved yet')
  expect(miss).toContain('Retry')
  expect(miss).not.toContain('data-enter=')
  expect(miss).not.toContain('Show the result')
})
