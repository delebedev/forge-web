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
