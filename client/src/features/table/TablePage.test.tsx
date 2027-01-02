import { expect, mock, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { RouterProvider } from '@shared/router'
import { TABLE_CLOSE, type TableCloseReason, type TableState } from '@contract/table-wire'
import type { TableEnd } from './session'

// The bundled deck lists load through Vite's import.meta.glob, which Bun cannot evaluate.
void mock.module('@features/game-setup/preconstructed', () => ({
  PRECONSTRUCTED_DECKS: [],
  COMMANDER_DECKS: [],
  startersFor: () => [],
}))
const { lastGame, Lobby, waitingFor } = await import('./Lobby')
const { askHolds, askNow, question } = await import('./TableDialog')
const { ending } = await import('./TableEnd')
const { ana, ben, cleo, computer, empty, fakeSession, playing, tableOf, viewOf } =
  await import('./Table.stories.fixtures')

test('the lobby names what the start waits for and whom, to each person', () => {
  const closed = empty(4, 'closed')
  const cases: [TableState['seats'], number, string][] = [
    [[ana(), ben()], 1, 'Waiting for someone to take seat 3.'],
    [[ana(), ...[2, 3, 4].map((seat) => empty(seat, 'closed'))], 1, 'Open a seat or add'],
    [[ana(), ben({ connected: false }), cleo(), closed], 1, 'Waiting for Ben to reconnect.'],
    [[ana(), ben(), cleo({ deck: null }), closed], 2, 'Waiting for Cleo to choose a deck.'],
    [[ana(), ben(), cleo({ deck: null }), closed], 3, 'Waiting for you to choose a deck.'],
    [
      [ana(), ben(), cleo(), computer(4, 'Vivi', { deck: null })],
      2,
      'Waiting for Ana to choose a deck for Vivi.',
    ],
    [[ana(), ben({ ready: false }), cleo(), closed], 2, 'Waiting for you to be ready.'],
    [[ana(), ben(), cleo(), computer(4, 'Vivi')], 1, 'You can start the game.'],
    [[ana(), ben(), cleo(), computer(4, 'Vivi')], 3, 'Waiting for Ana to start the game.'],
    [[ana({ connected: false }), ben()], 2, 'Waiting for Ana to reconnect.'],
  ]
  for (const [seats, you, says] of cases) {
    expect(waitingFor(tableOf(seats, { you }))).toContain(says)
  }
  expect(waitingFor(tableOf([ana()], { groupStart: 'a'.repeat(32) }), true)).toContain(
    'You can still add a computer.',
  )
  const away = [ana({ connected: false }), ben()]
  expect(waitingFor(tableOf(away, { hostGraceMs: 600_000 }))).toContain('after 10 minutes.')
  expect(waitingFor(tableOf(away))).toContain('after 1 minute.')
  expect(waitingFor(playing([ana(), ben()]))).toBe('Waiting for the running game to end.')
})

test('the lobby explains a changed group with the current reason to wait', () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'location')
  Object.defineProperty(globalThis, 'location', {
    configurable: true,
    writable: true,
    value: new URL('https://forge.test/play/table'),
  })
  try {
    const current = tableOf([ana(), ben(), cleo({ ready: false })], { groupStart: 'a'.repeat(32) })
    const render = (table: TableState) =>
      renderToStaticMarkup(
        <RouterProvider>
          <Lobby
            table={table}
            connected
            session={fakeSession(viewOf(table))}
            onAsk={() => {}}
            onPrepare={() => {}}
          />
        </RouterProvider>,
      )
    expect(render({ ...current, startChanged: true })).toMatch(
      /role="status">The table changed\. Waiting for Cleo to be ready\.<\/p>/,
    )
    expect(render(current)).not.toContain('The table changed.')
  } finally {
    if (previous) {
      Object.defineProperty(globalThis, 'location', previous)
    } else {
      Reflect.deleteProperty(globalThis, 'location')
    }
  }
})

test('every end of a table has its own title and a next step, for host and guest', () => {
  const ends: TableEnd[] = [...(Object.keys(TABLE_CLOSE) as TableCloseReason[]), 'lost', 'leaving']
  expect(new Set(ends.map((end) => ending(end, false).title)).size).toBe(ends.length)
  for (const end of ends) {
    for (const host of [true, false]) {
      const { again, open } = ending(end, host)
      expect([end, !!again || !!open || ['hosting', 'leaving'].includes(end)]).toEqual([end, true])
    }
  }
})

test('the lobby says how the last game ended', () => {
  expect(lastGame({ how: 'won', game: 1, name: 'Cleo' })).toBe('Cleo won the last game.')
  expect(lastGame({ how: 'draw', game: 1 })).toContain('a draw')
  expect(lastGame({ how: 'computers', game: 1 })).toContain('The computers won')
  expect(lastGame({ how: 'stopped', game: 1 })).toContain('host stopped')
  expect(lastGame({ how: 'host-reloaded', game: 1 })).toContain('page reloaded')
  const refused = { name: 'Vivi', deck: 'Vivi - Spellslinger' }
  expect(lastGame({ how: 'failed', game: 1, refused })).toContain(
    'Vivi’s deck, Vivi - Spellslinger',
  )
  const failed = { how: 'failed', game: 1, refused: null } as const
  expect(lastGame(failed, 'guest')).toContain('Select I’m ready')
  expect(lastGame(failed, 'host')).toContain('when everyone is ready')
  expect(lastGame(failed, 'pod')).toContain('Return to the draft pod')
  expect(lastGame({ how: 'failed', game: 1, begun: true, refused: null })).toContain('broke')
})

test('a question to remove someone falls away once they are back or gone', () => {
  const away = playing([ana(), ben({ connected: false }), cleo()])
  const ask = askNow(away, { act: 'remove', seat: 2, name: 'Ben' })
  expect(askHolds(ask, away)).toBe(true)
  expect(askHolds(ask, playing([ana(), ben(), cleo()]))).toBe(false)
  const gone = { connected: false }
  expect(askHolds(ask, playing([ana(), ben({ ...gone, name: 'Dan' }), cleo()]))).toBe(false)
  expect(askHolds(ask, playing([ana(), ben({ ...gone, left: true }), cleo()]))).toBe(false)
  expect(askHolds(ask, playing([ana(), computer(2, 'Vivi', { name: 'Ben' }), cleo()]))).toBe(false)
  expect(askHolds(ask, tableOf([ana(), ben(), cleo()], { game: 1 }))).toBe(false)
})

test('a question about one game does not reach the next', () => {
  const first = playing([ana(), ben()])
  const ask = askNow(first, { act: 'concede' })
  expect(askHolds(ask, first)).toBe(true)
  expect(askHolds(ask, { ...first, game: 2 })).toBe(false)
})

test('conceding, leaving and closing the table say what each costs', () => {
  const guest = playing([ana(), ben(), cleo()], { you: 2 })
  const host = { ...guest, you: 1 }
  const text = (table: TableState, act: 'concede' | 'leave' | 'stop') =>
    question(askNow(table, { act }), table)
  const heroes = { ...guest, format: 'commander-archenemy' as const }
  expect(text(heroes, 'concede').text).toContain('All three heroes lose')
  expect(text(heroes, 'leave').text).toContain('All three heroes lose')
  const paired = { ...guest, format: 'commander-2hg' as const }
  expect(text(paired, 'concede').text).toContain('You and your teammate lose')
  expect(text(paired, 'leave').text).toContain('You and your teammate lose')
  expect(text(guest, 'concede').text).toContain('You keep your seat')
  expect(text(guest, 'leave').text).toContain('give up your seat for good')
  expect(text(host, 'leave').text).toContain('everyone loses their seat')
  expect(text(host, 'stop').text).toContain('Everyone keeps their seat')
  const discard = 'You lose your draft picks.'
  for (const running of [host, guest]) {
    const lobby = tableOf([ana(), ben()], { you: running.you, format: 'draft' })
    const leave = { act: 'leave', discard } as const
    expect(question(askNow(lobby, leave), lobby).text).toContain(discard)
    expect(question(askNow(running, leave), running).text).not.toContain(discard)
  }
})

test('conceding and removing say when they end the game', () => {
  const says = (table: TableState, out?: number[]) =>
    question(askNow(table, { act: 'concede' }), table, out).text
  const away = ben({ connected: false })
  const removal = (table: TableState, out?: number[]) =>
    question(askNow(table, { act: 'remove', seat: 2, name: 'Ben' }), table, out).text
  const bots = [computer(2, 'Vivi'), computer(3, 'Teval')]
  expect(says(playing([ana(), ben(), cleo()]))).toContain('the others play on')
  expect(says(playing([ana(), ben(), cleo()]), [3])).toContain('Ben wins')
  expect(says(playing([ana(), ben({ left: true }), cleo()]))).toContain('Cleo wins')
  expect(says(playing([ana(), bots[0]!]))).toContain('Vivi wins')
  expect(says(playing([ana(), ...bots]))).toContain('the game ends')
  expect(removal(playing([ana(), away]))).toContain('You win')
  expect(removal(playing([ana(), away, cleo()]))).toContain('The others play on')
  expect(removal(playing([ana(), away, cleo()]), [1])).toContain('Cleo wins')
})
