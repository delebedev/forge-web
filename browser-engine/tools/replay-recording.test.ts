import { describe, expect, test } from 'bun:test'

import {
  AnnotationType,
  GameStateType,
  GREMessageType,
  KeyValuePairValueType,
  ZoneType,
  type GameStateMessage,
  type GREToClientMessage,
} from '@engine/generated/gre'
import { applyGsm, EMPTY_GAME_STATE } from '@engine/state/gre-accumulator'
import { DESIGNATION_TYPE_COMMANDER } from '@engine/state/gre-constants'
import { countTurns, cutStretch, picturedCards } from './replay-recording'

const int = (key: string, value: number) => ({
  key,
  type: KeyValuePairValueType.Int32,
  valueInt32: [value],
})
const message = (gameStateMessage: GameStateMessage): GREToClientMessage[] => [
  { type: GREMessageType.GameStateMessage, msgId: 9, gameStateMessage },
]
const turn = (turnNumber: number, activePlayer: number) => ({ turnNumber, activePlayer })

/** The first player's commander hits the second in turn 1 and the last in turn 3. */
const gameOf = (players: number) => [
  message({
    type: GameStateType.Full,
    gameStateId: 1,
    turnInfo: turn(1, 1),
    players: Array.from({ length: players }, (_, index) => ({
      systemSeatNumber: index + 1,
      lifeTotal: 40,
      teamId: index + 1,
    })),
    zones: [
      { zoneId: 1, type: ZoneType.Battlefield, objectInstanceIds: [100, 101] },
      { zoneId: 2, type: ZoneType.Stack, objectInstanceIds: [] },
    ],
    gameObjects: [100, 101].map((instanceId) => ({
      instanceId,
      grpId: instanceId * 10,
      zoneId: 1,
      ownerSeatId: 1,
      controllerSeatId: 1,
    })),
    // The commander names its owner and its card, each in a row of its own.
    persistentAnnotations: [1, 100].map((holder) => ({
      id: 50 + holder,
      type: [AnnotationType.Designation],
      affectorId: holder,
      affectedIds: [holder],
      details: [int('DesignationType', DESIGNATION_TYPE_COMMANDER), int('grpid', 1000)],
    })),
    timers: [{ timerId: 1 }],
  }),
  ...[
    { turnNumber: 1, seat: 2, life: 33, damage: 7 },
    { turnNumber: 3, seat: players, life: players === 2 ? 29 : 36, damage: 4 },
  ].map(({ turnNumber, seat, life, damage }, index) =>
    message({
      type: GameStateType.Diff,
      gameStateId: 2 + index,
      turnInfo: turn(turnNumber, 1),
      players: [{ systemSeatNumber: seat, lifeTotal: life, teamId: seat }],
      annotations: [
        {
          id: 60 + index,
          type: [AnnotationType.DamageDealt],
          affectorId: 100,
          affectedIds: [seat],
          details: [int('damage', damage), int('type', 1)],
        },
      ],
    }),
  ),
  message({ type: GameStateType.Diff, gameStateId: 4, turnInfo: turn(4, 2) }),
]

const play = (batches: GREToClientMessage[][]) =>
  batches
    .flat()
    .reduce((state, next) => applyGsm(state, next.gameStateMessage ?? {}), EMPTY_GAME_STATE)

describe.each<{ players: number; before: number[]; after: number[] }>([
  { players: 2, before: [40, 33], after: [40, 29] },
  { players: 3, before: [40, 33, 40], after: [40, 33, 36] },
  { players: 4, before: [40, 33, 40, 40], after: [40, 33, 40, 36] },
])('a recorded game of $players', ({ players, before, after }) => {
  const game = gameOf(players)
  const life = (state: ReturnType<typeof play>) =>
    [...state.tables.players.values()].map((player) => player.lifeTotal)

  test('cut to its last turns ends on the board of the whole game', () => {
    const whole = play(game)
    const cut = cutStretch(game, { from: 3 })
    const end = play(cut)

    expect(cut).toHaveLength(3)
    expect(life(end)).toEqual(after)
    expect(end.tables.zones.get(1)).toEqual(whole.tables.zones.get(1)!)
    expect([...end.tables.objects.keys()]).toEqual([...whole.tables.objects.keys()])
    expect(end.turn).toEqual(whole.turn)
    expect(end.commanderDamage).toEqual(whole.commanderDamage)
    // Both hits land on the same player when there are only two.
    expect(end.commanderDamage).toHaveLength(players === 2 ? 1 : 2)
  })

  test('opens a cut on the turn before its first change', () => {
    const opening = play(cutStretch(game, { from: 3 }).slice(0, 1))
    expect(life(opening)).toEqual(before)
    expect(opening.turn.turnNumber).toBe(1)
  })

  test('is counted turn by turn', () => {
    const permanents = [2, ...Array<number>(players - 1).fill(0)]
    expect(countTurns(game)).toMatchObject([
      { turn: 1, life: before, permanents, commanders: 1, hits: 1 },
      { turn: 3, life: after, hits: 1 },
      { turn: 4, activeSeat: 2, hits: 0 },
    ])
  })
})

test('a cut stops after the last turn asked for', () => {
  expect(play(cutStretch(gameOf(3), { to: 3 })).turn.turnNumber).toBe(3)
})

test('a cut leaves the clocks out, and a message that holds only a clock', () => {
  const game = gameOf(3)
  const clock = message({ type: GameStateType.Diff, gameStateId: 5, timers: [{ timerId: 1 }] })
  const cut = cutStretch([...game, clock], {})
  expect(cut).toHaveLength(game.length)
  expect(cut[0]![0]!.gameStateMessage).not.toHaveProperty('timers')
})

test('a card is saved with its picture and without the engine’s token script', () => {
  const cards = { 2: { name: 'Goblin Token', tokenScript: 'r_1_1_goblin' } }
  expect(
    picturedCards(cards as never, {
      'token:r_1_1_goblin': ['token', null],
      'artist:token:r_1_1_goblin': ['Painter', null],
    }),
  ).toEqual({
    2: { name: 'Goblin Token', imageUrl: 'token', artist: 'Painter' },
  } as never)
})
