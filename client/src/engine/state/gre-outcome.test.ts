import { expect, test } from 'bun:test'
import { ResultReason, ResultType } from '../generated/gre'
import { finalBoardDetail, outcomeFromResults } from './gre-outcome'
import { seatMarkers } from './seat-state'

const loss = outcomeFromResults(
  [{ result: ResultType.WinLoss, reason: ResultReason.Game, winningTeamId: 2 }],
  1,
)!

test('a generic loss names only the commander whose own damage reached the limit', () => {
  const markers = seatMarkers(
    [],
    new Map([
      [1, { grpId: 1, name: 'Kraum', types: 'Creature' }],
      [2, { grpId: 2, name: 'Cloud, Ex-SOLDIER', types: 'Creature' }],
    ]),
    [
      { commanderSeatId: 2, grpId: 1, recipientSeatId: 1, damage: 12 },
      { commanderSeatId: 3, grpId: 2, recipientSeatId: 1, damage: 21 },
    ],
    [1, 2, 3, 4],
  ).get(1)!
  expect(finalBoardDetail(loss, markers)).toBe(
    'Commander damage from Cloud, Ex-SOLDIER reached the limit of 21.',
  )
  expect(
    finalBoardDetail(
      loss,
      markers.map((m) => ({ ...m, value: 12 })),
    ),
  ).toBe(loss.detail)
  expect(
    finalBoardDetail(
      loss,
      markers.map((m) => ({ ...m, unknown: true, value: null })),
    ),
  ).toBe(loss.detail)
  expect(finalBoardDetail(loss, undefined)).toBe(loss.detail)
  const concession = { ...loss, reason: ResultReason.Concede, detail: 'You lost by concession' }
  expect(finalBoardDetail(concession, markers)).toBe(concession.detail)
})
