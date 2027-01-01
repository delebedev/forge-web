import { expect, test } from 'bun:test'
import type { BoardSnapshot } from '@engine/runtime/snapshot'
import { ResultReason } from '@engine/generated/gre'
import { LossReason } from '@engine/state/gre-outcome'
import { seatMarkers } from '@engine/state/seat-state'
import { outcomeBoard } from '../catalogue/fixtures'
import {
  commanderFinishBoard,
  tableBoard,
  tablePeople,
  tableResultBoard,
} from '../catalogue/table-fixtures'
import { playerNames } from './player-names'
import { leftOutcome, resultSummary } from './result-summary'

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

test('the result names the winner for everyone who did not win', () => {
  const result = (board: BoardSnapshot) => resultSummary(board, board.outcome!, tablePeople().names)
  const lost = tableResultBoard()
  expect(result(lost)).toEqual({ title: 'Defeat', detail: 'Ada won the game.' })
  expect(result(tableResultBoard(true))).toEqual({ title: 'Victory' })
  // No winning team in the result: the last player left won, but only once the viewer is out.
  const teamless = { ...lost, outcome: { ...lost.outcome!, winningTeamId: 0 } }
  expect(result(teamless).detail).toBe('Ada won the game.')
  const outlasted = { ...tableBoard({ out: [1, 2] }), outcome: teamless.outcome }
  expect(result(outlasted).detail).toBe('The computers won the game.')
  const unknown = { ...teamless.outcome, viewerResult: 'unknown' as const }
  const playing = { ...tableBoard({ out: [3, 4] }), outcome: unknown }
  expect(result(playing)).toEqual({ title: 'Game over' })
})

test('a solo loss with several opponents left explains why the viewer lost', () => {
  const board = tableBoard({ out: [1] })
  const loss = { ...tableResultBoard().outcome!, winningTeamId: 0 }
  const conceded = { ...loss, reason: ResultReason.Concede }
  expect(resultSummary(board, conceded).detail).toBe('You conceded.')
  expect(resultSummary(board, conceded, tablePeople().names).detail).toBe(
    'The computers won the game.',
  )
  board.viewer.markers = seatMarkers(
    [],
    new Map(),
    [{ commanderSeatId: 2, recipientSeatId: 1, grpId: 702, damage: 21 }],
    [1, 2, 3, 4],
  ).get(1)
  expect(resultSummary(board, loss).detail).toContain('reached the limit of 21')
})

test('leaving a solo pod says you conceded, even if one opponent is left', () => {
  const board = tableBoard({ out: [2, 3] })
  expect(resultSummary(board, leftOutcome)).toEqual({ title: 'Defeat', detail: 'You conceded.' })
})

test('leaving a solo team game says you conceded when computers have names', () => {
  const fixture = tableBoard()
  const seatBoards = fixture.seatBoards!.map((seat) => ({
    ...seat,
    player: { ...seat.player, teamId: seat.player.seatId <= 2 ? 1 : 2 },
  }))
  const board = { ...fixture, seatBoards }
  const names = playerNames(board, null)
  expect(names?.size).toBe(3)
  expect(resultSummary(board, leftOutcome, names)).toEqual({
    title: 'Defeat',
    detail: 'You conceded.',
  })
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

test('poison explains victory at positive life, while concession keeps its own explanation', () => {
  const board = outcomeBoard()
  const win = board.outcome!
  board.lossReasons = { [board.opponentSeatId]: LossReason.Poison }
  expect(resultSummary(board, win).detail).toBe('Your opponent lost to poison.')
  expect(resultSummary(board, { ...win, reason: ResultReason.Concede }).detail).toBe(
    'Your opponent conceded.',
  )
  expect(resultSummary(board, { ...win, reason: ResultReason.Timeout }).detail).toBe(
    'Your opponent ran out of time.',
  )
})

test('a loss at a friends’ table explains only the viewer’s cause', () => {
  const board = tableResultBoard()
  const names = tablePeople().names
  const loss = board.outcome!
  board.lossReasons = { 3: LossReason.Poison }
  expect(resultSummary(board, loss, names)).toEqual({
    title: 'Defeat',
    detail: 'Ada won the game.',
  })
  board.lossReasons = { ...board.lossReasons, 1: LossReason.DrawFromEmptyLibrary }
  expect(resultSummary(board, loss, names)).toEqual({
    title: 'Defeat',
    detail: 'Ada won the game. You lost after trying to draw from an empty library.',
    lossDetail: 'You lost after trying to draw from an empty library.',
  })
})

test('victory attributes different losses to the affected seats', () => {
  const board = tableResultBoard(true)
  board.lossReasons = { 2: LossReason.Poison, 4: LossReason.DrawFromEmptyLibrary }
  expect(resultSummary(board, board.outcome!, tablePeople().names).detail).toBe(
    'Ada lost to poison. Tymna lost after trying to draw from an empty library.',
  )
})
