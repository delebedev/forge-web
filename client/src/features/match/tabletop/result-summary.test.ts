import { expect, test } from 'bun:test'
import { ResultReason } from '@engine/generated/gre'
import { seatMarkers } from '@engine/state/seat-state'
import { outcomeBoard } from '../catalogue/fixtures'
import { commanderFinishBoard, tablePeople, tableResultBoard } from '../catalogue/table-fixtures'
import { resultSummary } from './result-summary'

test('one commander reached the limit for all opponents, respecting private table names', () => {
  const board = commanderFinishBoard()
  const summary = resultSummary(board, board.outcome!)
  expect(summary.totals?.map((row) => row.damage)).toEqual([31, 26, 28])
  expect(summary.totals?.[0]?.name).toBe('Kraum')
  expect(summary.detail).toContain('Atraxa')
  expect(resultSummary(board, board.outcome!, tablePeople().names).totals?.[0]?.name).toBe('Ada')
  expect(
    resultSummary(board, { ...board.outcome!, reason: ResultReason.Concede }).totals,
  ).toBeUndefined()
})

test('missing damage, a different commander or an unknown total cannot complete a sweep', () => {
  const board = commanderFinishBoard()
  const last = board.seatBoards![3]!.player
  const marker = last.markers![0]!
  const partner = seatMarkers(
    [],
    new Map(),
    [{ commanderSeatId: 1, recipientSeatId: 4, grpId: 702, damage: 28 }],
    [1, 2, 3, 4],
  ).get(4)!
  for (const markers of [[], partner, [{ ...marker, unknown: true }], [{ ...marker, value: 20 }]]) {
    last.markers = markers
    expect(resultSummary(board, board.outcome!).totals).toBeUndefined()
  }
})

test('a named winner takes priority over the viewer’s own loss in a multiplayer game', () => {
  const board = tableResultBoard()
  expect(resultSummary(board, board.outcome!, tablePeople().names).detail).toBe('Ada won the game.')
})

test('a generic win leaves out the boilerplate and reports only known facts', () => {
  const board = outcomeBoard()
  const win = board.outcome!
  expect(resultSummary(board, win)).toEqual({ title: 'Victory' })
  board.viewer.lifeTotal = 1
  expect(resultSummary(board, win).detail).toBe('You won with 1 life left.')
  expect(resultSummary(board, { ...win, viewerResult: 'draw', title: 'Draw' })).toEqual({
    title: 'Draw',
    detail: undefined,
  })
  expect(resultSummary(board, { ...win, reason: ResultReason.Concede }).detail).toBe(
    'Your opponent conceded.',
  )
})
