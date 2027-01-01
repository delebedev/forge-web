import { expect, test } from 'bun:test'
import { applyLobby, createLobby, lobbyDeal } from './table-lobby.ts'
import type { TableCommand } from './table-wire.ts'

test('a team table needs four seats and reports the names of both winners', () => {
  const table = createLobby({ format: 'commander-2hg', name: 'Ann' }, null)
  const host = table.seats[0]!
  host.socket = 1
  const send = (command: Exclude<TableCommand, { type: 'close' }>) =>
    applyLobby(table, host, command, () => {})
  expect(send({ type: 'seat', seat: 4, to: 'closed' })).toBe(false)
  send({ type: 'deck', deck: { name: 'Atraxa', list: 'A' } })
  for (const [index, name] of ['Giada', 'Teval', 'Vivi'].entries()) {
    expect(send({ type: 'start' })).toBe(false)
    expect(send({ type: 'computer', seat: index + 2, deck: { name, list: name } })).toBe(true)
  }
  expect(send({ type: 'start' })).toBe(true)
  expect(lobbyDeal(table).players.map((p) => p.seat)).toEqual([1, 2, 3, 4])
  expect(send({ type: 'started', game: 1 })).toBe(true)
  expect(send({ type: 'finished', game: 1, winner: 2 })).toBe(true)
  expect(table.last).toEqual({ how: 'won', game: 1, name: 'Teval and Vivi' })
})

test.each([
  { winner: 1, name: 'Ann and Bea and Giada' },
  { winner: 2, name: 'Vivi' },
])('an Archenemy table reserves the boss and reports team $winner', ({ winner, name }) => {
  const table = createLobby<string, number>({ format: 'commander-archenemy', name: 'Ann' }, 'ann')
  const host = table.seats[0]!
  const guest = table.seats[1]!
  const ally = table.seats[2]!
  const boss = table.seats[3]!
  host.socket = 1
  const send = (command: Exclude<TableCommand, { type: 'close' }>) =>
    applyLobby(table, host, command, () => {})
  expect(ally.kind).toBe('open')
  expect(boss.kind).toBe('computer')
  for (const to of ['open', 'closed'] as const) {
    expect(send({ type: 'seat', seat: 4, to })).toBe(false)
  }
  expect(send({ type: 'seat', seat: 3, to: 'closed' })).toBe(false)
  send({ type: 'deck', deck: { name: 'Atraxa', list: 'A' } })
  Object.assign(guest, { kind: 'person', name: 'Bea', owner: 'bea', socket: 2 })
  applyLobby(table, guest, { type: 'deck', deck: { name: 'Teval', list: 'T' } }, () => {})
  applyLobby(table, guest, { type: 'ready', ready: true }, () => {})
  expect(send({ type: 'computer', seat: 3, deck: { name: 'Giada', list: 'G' } })).toBe(true)
  expect(send({ type: 'start' })).toBe(false)
  expect(send({ type: 'computer', seat: 4, deck: { name: 'Vivi', list: 'V' } })).toBe(true)
  expect(send({ type: 'start' })).toBe(true)
  expect(lobbyDeal(table).players.map(({ seat, person }) => [seat, person])).toEqual([
    [1, true],
    [2, true],
    [3, false],
    [4, false],
  ])
  expect(send({ type: 'started', game: 1 })).toBe(true)
  expect(send({ type: 'finished', game: 1, winner })).toBe(true)
  expect(table.last).toEqual({ how: 'won', game: 1, name })
  expect(boss.kind).toBe('computer')
})
