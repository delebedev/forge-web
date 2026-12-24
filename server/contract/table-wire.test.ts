import { expect, test } from 'bun:test'
import {
  computerName,
  startProblem,
  TABLE_CLOSE,
  tableCloseReason,
  TableNameSchema,
  type TableSeat,
} from './table-wire.ts'

const seat = (number: number, patch: Partial<TableSeat>): TableSeat => ({
  seat: number,
  kind: 'person',
  name: `Player ${number}`,
  host: number === 1,
  deck: 'Goblins',
  ready: true,
  connected: true,
  link: 1,
  left: false,
  player: null,
  ...patch,
})
const closed = (number: number) =>
  seat(number, { kind: 'closed', name: null, deck: null, ready: false, connected: false })
const computer = (number: number) =>
  seat(number, { kind: 'computer', name: 'Goblins', connected: false, link: 0 })

test('a table starts once every seat is closed, a ready computer or a ready person who is there', () => {
  const people = [seat(1, {}), seat(2, {})]
  expect(startProblem([...people, closed(3), closed(4)])).toBeNull()
  expect(startProblem([...people, computer(3), closed(4)])).toBeNull()
  expect(startProblem([seat(1, {}), closed(2), closed(3), closed(4)])).toEqual({ why: 'few' })
  expect(startProblem([...people, closed(3), seat(4, { kind: 'open' })])).toEqual({
    why: 'open',
    seat: 4,
  })
  const late = (patch: Partial<TableSeat>) => startProblem([...people, seat(3, patch), closed(4)])
  expect(late({ connected: false })).toEqual({ why: 'away', seat: 3 })
  expect(late({ deck: null, ready: false })).toEqual({ why: 'deck', seat: 3 })
  expect(late({ ready: false })).toEqual({ why: 'ready', seat: 3 })
})

test('only the relay’s own close codes say why; any other close is a lost connection', () => {
  expect(tableCloseReason(TABLE_CLOSE.started)).toBe('started')
  expect(tableCloseReason(1006)).toBeUndefined()
  expect(tableCloseReason(1013)).toBeUndefined()
  expect(new Set(Object.values(TABLE_CLOSE)).size).toBe(Object.keys(TABLE_CLOSE).length)
})

test('a computer goes by the first part of its deck name, as long as a name may be', () => {
  expect(computerName('Krenko - Goblin Swarm')).toBe('Krenko')
  expect(computerName("Y'shtola - Spell Control (custom)")).toBe("Y'shtola")
  expect(computerName('Green Stompy')).toBe('Green Stompy')
  expect(computerName(' - ')).toBe('Computer')
  expect(TableNameSchema.safeParse(computerName('A deck with a very long name')).success).toBe(true)
})
