import { expect, test } from 'bun:test'
import {
  AnnotationType,
  GameStateType,
  ManaColor,
  ManaSpecType,
  Phase,
  Step,
  Visibility,
  ZoneType,
} from '../generated/gre'
import { applyGsm, EMPTY_GAME_STATE } from './gre-accumulator'
import { buildBoardProjection } from './gre-projection'

test('player views follow added, spent and emptied mana in both seats and redact unavailable sources', () => {
  const meta = new Map([
    [10, { grpId: 10, name: 'Orzhov Signet' }],
    [11, { grpId: 11, name: 'Face-down source' }],
    [12, { grpId: 12, name: 'Opponent hand source' }],
    [13, { grpId: 13, name: 'Unlisted source' }],
  ])
  const white = { manaId: 10, color: ManaColor.White, count: 1, srcInstanceId: 100 }
  const black = { manaId: 11, color: ManaColor.Black, count: 1, srcInstanceId: 100 }
  const red = { manaId: 12, color: ManaColor.Red, count: 3, srcInstanceId: 101 }
  const initial = applyGsm(EMPTY_GAME_STATE, {
    type: GameStateType.Full,
    gameStateId: 1,
    players: [
      { systemSeatNumber: 1, manaPool: [white, black, red] },
      {
        systemSeatNumber: 2,
        manaPool: [
          {
            manaId: 10,
            color: ManaColor.Blue,
            count: 1,
            srcInstanceId: 102,
            specs: [{ type: ManaSpecType.Restricted }],
          },
          {
            manaId: 11,
            color: ManaColor.Green,
            count: 2,
            srcInstanceId: 103,
            specs: [{ type: ManaSpecType.DoesNotEmpty }],
          },
          { manaId: 12, color: ManaColor.Green, count: 0, srcInstanceId: 100 },
        ],
      },
    ],
    zones: [
      { zoneId: 28, type: ZoneType.Battlefield, objectInstanceIds: [100, 101] },
      { zoneId: 29, type: ZoneType.Hand, ownerSeatId: 2, objectInstanceIds: [102] },
    ],
    gameObjects: [
      { instanceId: 100, grpId: 10, visibility: Visibility.Public },
      { instanceId: 101, grpId: 11, visibility: Visibility.Public, isFacedown: true },
      { instanceId: 102, grpId: 12, visibility: Visibility.Private, viewers: [2] },
      { instanceId: 103, grpId: 13, visibility: Visibility.Public },
    ],
    persistentAnnotations: [
      {
        id: 1,
        type: [AnnotationType.ManaDetails],
        affectorId: 101,
        affectedIds: [12],
        details: [{ key: 'ManaSpecType_DoesNotEmpty', valueInt32: [1] }],
      },
    ],
  })
  const board = buildBoardProjection(initial, meta, false)
  expect(board.viewer.manaPool).toMatchObject([
    {
      color: ManaColor.White,
      count: 1,
      sourceName: 'Orzhov Signet',
      persistent: false,
      restricted: false,
    },
    {
      color: ManaColor.Black,
      count: 1,
      sourceName: 'Orzhov Signet',
      persistent: false,
      restricted: false,
    },
    { color: ManaColor.Red, count: 3, persistent: true, restricted: false },
  ])
  expect(board.opponent?.manaPool).toMatchObject([
    { color: ManaColor.Blue, count: 1, persistent: false, restricted: true },
    { color: ManaColor.Green, count: 2, persistent: true, restricted: false },
  ])

  const spent = applyGsm(initial, {
    type: GameStateType.Diff,
    prevGameStateId: 1,
    gameStateId: 2,
    turnInfo: { phase: Phase.Combat, step: Step.DeclareBlock },
    players: [{ systemSeatNumber: 1, manaPool: [{ ...red, count: 2 }] }],
  })
  expect(buildBoardProjection(spent, meta, false).viewer.manaPool).toMatchObject([
    { color: ManaColor.Red, count: 2, persistent: true },
  ])
  expect(buildBoardProjection(spent, meta, false).opponent?.manaPool).toEqual(
    board.opponent?.manaPool,
  )

  const emptied = applyGsm(spent, {
    type: GameStateType.Diff,
    prevGameStateId: 2,
    gameStateId: 3,
    turnInfo: { phase: Phase.Main2 },
    players: [{ systemSeatNumber: 1 }],
    diffDeletedPersistentAnnotationIds: [1],
  })
  expect(buildBoardProjection(emptied, meta, false).viewer.manaPool).toEqual([])
})

test('floating mana is named by the name its source has now', () => {
  const state = applyGsm(EMPTY_GAME_STATE, {
    type: GameStateType.Full,
    gameStateId: 1,
    players: [
      {
        systemSeatNumber: 1,
        manaPool: [{ manaId: 10, color: ManaColor.Green, count: 1, srcInstanceId: 100 }],
      },
    ],
    zones: [{ zoneId: 28, type: ZoneType.Battlefield, objectInstanceIds: [100] }],
    gameObjects: [{ instanceId: 100, grpId: 10, name: 11, visibility: Visibility.Public }],
  })
  const meta = new Map([
    [10, { grpId: 10, titleId: 10, name: 'Llanowar Elves' }],
    [11, { grpId: 11, titleId: 11, name: 'Grizzly Bears' }],
  ])
  expect(buildBoardProjection(state, meta, false).viewer.manaPool?.[0]?.sourceName).toBe(
    'Grizzly Bears',
  )
})

test('mana pip identity survives metadata arrival, spending down its count and pool ID renumbering', () => {
  const spendingEntry = { color: ManaColor.White, manaId: 10, srcInstanceId: 100, count: 1 }
  const retained = {
    color: ManaColor.Black,
    manaId: 11,
    srcInstanceId: 100,
    abilityGrpId: 80,
    count: 2,
    specs: [{ type: ManaSpecType.FromSnow }, { type: ManaSpecType.Restricted }],
  }
  const initial = applyGsm(EMPTY_GAME_STATE, {
    type: GameStateType.Full,
    gameStateId: 1,
    players: [{ systemSeatNumber: 1, manaPool: [spendingEntry, retained] }],
    zones: [{ zoneId: 28, type: ZoneType.Battlefield, objectInstanceIds: [100] }],
    gameObjects: [{ instanceId: 100, grpId: 10, visibility: Visibility.Public }],
  })
  const before = buildBoardProjection(initial, new Map(), false).viewer.manaPool?.[1]
  expect(before?.key).toBeTruthy()
  expect(before?.sourceName).toBeUndefined()

  const next = applyGsm(initial, {
    gameStateId: 2,
    players: [
      {
        systemSeatNumber: 1,
        manaPool: [
          { ...retained, manaId: 10, count: 1, specs: [...retained.specs].reverse() },
          { ...retained, manaId: 11, abilityGrpId: 81 },
          { ...retained, manaId: 12, specs: [{ type: ManaSpecType.Restricted }] },
          { ...retained, manaId: 13, srcInstanceId: 101 },
        ],
      },
    ],
  })
  const meta = new Map([[10, { grpId: 10, name: 'Orzhov Signet' }]])
  const pool = buildBoardProjection(next, meta, false).viewer.manaPool ?? []
  expect(pool[0]).toMatchObject({ key: before?.key, sourceName: 'Orzhov Signet', count: 1 })
  expect(new Set(pool.map((mana) => mana.key)).size).toBe(4)
})
