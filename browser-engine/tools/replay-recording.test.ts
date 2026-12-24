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

/** Three players; the first one's commander hits the second in turn 1 and the third in turn 3. */
const game = [
  message({
    type: GameStateType.Full,
    gameStateId: 1,
    turnInfo: turn(1, 1),
    players: [1, 2, 3].map((seat) => ({ systemSeatNumber: seat, lifeTotal: 40, teamId: seat })),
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
    { turnNumber: 3, seat: 3, life: 36, damage: 4 },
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

describe('a recorded game', () => {
  test('cut to its last turns ends on the board of the whole game', () => {
    const whole = play(game)
    const cut = cutStretch(game, { from: 3 })
    const end = play(cut)

    expect(cut).toHaveLength(3)
    expect(end.tables.players.get(2)?.lifeTotal).toBe(33)
    expect(end.tables.zones.get(1)).toEqual(whole.tables.zones.get(1)!)
    expect([...end.tables.objects.keys()]).toEqual([...whole.tables.objects.keys()])
    expect(end.turn).toEqual(whole.turn)
    expect(end.commanderDamage).toEqual(whole.commanderDamage)
    expect(end.commanderDamage).toHaveLength(2)
  })

  test('opens a cut on the turn before its first change', () => {
    const opening = play(cutStretch(game, { from: 3 }).slice(0, 1))
    expect(opening.tables.players.get(3)?.lifeTotal).toBe(40)
    expect(opening.turn.turnNumber).toBe(1)
  })

  test('stops after the last turn asked for', () => {
    expect(play(cutStretch(game, { to: 3 })).turn.turnNumber).toBe(3)
  })

  test('leaves the clocks out, and a message that holds only a clock', () => {
    const clock = message({ type: GameStateType.Diff, gameStateId: 5, timers: [{ timerId: 1 }] })
    const cut = cutStretch([...game, clock], {})
    expect(cut).toHaveLength(game.length)
    expect(cut[0]![0]!.gameStateMessage).not.toHaveProperty('timers')
  })

  test('is counted turn by turn', () => {
    expect(countTurns(game)).toMatchObject([
      { turn: 1, life: [40, 33, 40], permanents: [2, 0, 0], commanders: 1, hits: 1 },
      { turn: 3, life: [40, 33, 36], hits: 1 },
      { turn: 4, activeSeat: 2, hits: 0 },
    ])
  })
})

test('a card gets the picture of its own kind: a token never shows the card of the same name', () => {
  const images = { '0:goblin': ['card'], '1:goblin': ['token'], '0:tomb': ['dungeon'] }
  const cards = picturedCards(
    {
      1: { name: 'Goblin' },
      2: { name: 'Goblin Token', isToken: true },
      3: { name: 'Tomb', types: 'Dungeon', isToken: true },
      4: { name: 'Unknown' },
    } as never,
    images,
  )
  expect(Object.values(cards).map((card) => card.imageUrl)).toEqual([
    'card',
    'token',
    'dungeon',
    null,
  ])
  expect(cards['2']).not.toHaveProperty('isToken')
})
