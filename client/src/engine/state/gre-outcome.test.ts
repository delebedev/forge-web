import { expect, test } from 'bun:test'
import {
  AnnotationType,
  GameStage,
  GameStateType,
  ResultReason,
  ResultType,
} from '../generated/gre'
import { applyGsm, EMPTY_GAME_STATE } from './gre-accumulator'
import { finalBoardDetail, LossReason, outcomeFromResults } from './gre-outcome'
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

test('each seat keeps its loss reason through later frames, including a full state', () => {
  const seatLost = applyGsm(EMPTY_GAME_STATE, {
    gameStateId: 1,
    persistentAnnotations: [
      {
        id: 1,
        type: [AnnotationType.LossOfGame],
        affectedIds: [3, 4],
        details: [{ key: 'reason', valueString: [LossReason.Poison] }],
      },
    ],
  })
  expect(seatLost.outcome).toBeNull()
  const end = applyGsm(seatLost, {
    gameStateId: 2,
    type: GameStateType.Full,
    gameInfo: {
      stage: GameStage.GameOver,
      results: [{ result: ResultType.WinLoss, reason: ResultReason.Game, winningTeamId: 2 }],
    },
    persistentAnnotations: [
      { id: 2, type: [AnnotationType.LossOfGame], affectedIds: [3] },
      {
        id: 3,
        type: [AnnotationType.LossOfGame],
        affectedIds: [1],
        details: [{ key: 'reason', valueString: [LossReason.DrawFromEmptyLibrary] }],
      },
    ],
  })
  expect(end.lossReasons).toEqual({
    1: LossReason.DrawFromEmptyLibrary,
    3: LossReason.Poison,
    4: LossReason.Poison,
  })
  expect(seatLost.lossReasons).toEqual({ 3: LossReason.Poison, 4: LossReason.Poison })
})
