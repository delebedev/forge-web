import { expect, test } from 'bun:test'
import { applyGsm, EMPTY_GAME_STATE } from './gre-accumulator'
import { buildBoardProjection } from './gre-projection'
import { objectLabel } from './gre-tables'
import type { CardMeta } from './gre-view-types'
import {
  AnnotationType,
  CardType,
  GameObjectType,
  GameStateType,
  ZoneType,
  type GameObjectInfo,
  type GameStateMessage,
} from '../generated/gre'

const metadata = new Map<number, CardMeta>([
  [
    1000,
    {
      grpId: 1000,
      name: 'Creator',
      types: 'Creature',
      power: '5',
      toughness: '5',
      manaCost: '{3}{B}',
      rulesText: 'Creator rules',
      imageUrl: '/creator.jpg',
      abilities: {
        9000: {
          text: 'Whenever a creature dies, target opponent loses 1 life and you gain 1 life.',
        },
      },
    },
  ],
  [
    2000,
    {
      grpId: 2000,
      name: 'Other creator',
      abilities: { 9001: { text: 'At your upkeep, draw a card.' } },
    },
  ],
])
const emblem = (id: number, source = 1000, seat = 1): GameObjectInfo => ({
  instanceId: id,
  type: GameObjectType.Emblem,
  grpId: 2,
  objectSourceGrpId: source,
  parentId: 103,
  ownerSeatId: seat,
  controllerSeatId: seat,
  visibility: 1,
  zoneId: 26,
  uniqueAbilities: [{ id: 50, grpId: source === 1000 ? 9000 : 9001 }],
})
const frame: GameStateMessage = {
  type: GameStateType.Full,
  gameStateId: 1,
  players: [
    { systemSeatNumber: 1, lifeTotal: 25 },
    { systemSeatNumber: 2, lifeTotal: 1 },
  ],
  zones: [
    {
      zoneId: 26,
      type: ZoneType.Command,
      ownerSeatId: 0,
      objectInstanceIds: [131, 132, 133, 134, 135],
    },
  ],
  gameObjects: [
    emblem(131),
    emblem(132, 2000),
    emblem(133, 1000, 2),
    { instanceId: 134, type: 1, grpId: 2000, zoneId: 26, ownerSeatId: 1, controllerSeatId: 1 },
    { instanceId: 135, type: 0, grpId: 0, zoneId: 26, ownerSeatId: 1, controllerSeatId: 1 },
  ],
}

test('only public holders with ability identity survive until firing', () => {
  const holder = {
    ...emblem(171, 2000, 2),
    grpId: 5,
    type: GameObjectType.TriggerHolder,
    zoneId: 30,
  }
  const pending = applyGsm(EMPTY_GAME_STATE, {
    ...frame,
    zones: [{ zoneId: 30, type: ZoneType.Limbo, objectInstanceIds: [171, 172, 173] }],
    gameObjects: [
      holder,
      { ...holder, instanceId: 172, visibility: 3 },
      { ...holder, instanceId: 173, objectSourceGrpId: 0, uniqueAbilities: [] },
    ],
  })
  const board = buildBoardProjection(pending, metadata, false)
  expect(board.pendingEffects).toMatchObject([
    {
      source: {
        instanceId: 171,
        name: 'Other creator',
        controllerSeatId: 2,
        rulesText: 'At your upkeep, draw a card.',
      },
    },
  ])
  const fired = applyGsm(pending, {
    type: GameStateType.Diff,
    gameStateId: 2,
    diffDeletedInstanceIds: [171],
    gameObjects: [{ ...holder, instanceId: 175, type: GameObjectType.Ability, zoneId: 27 }],
  })
  expect(buildBoardProjection(fired, metadata, false).pendingEffects).toEqual([])
})

test('the rail groups matching temporary tokens without marking an identical permanent', () => {
  const ids = [101, 102, 103, 104, 105]
  const state = applyGsm(EMPTY_GAME_STATE, {
    ...frame,
    zones: [{ zoneId: 28, type: ZoneType.Battlefield, objectInstanceIds: ids }],
    gameObjects: ids.map((instanceId) => ({
      instanceId,
      grpId: 1000,
      type: GameObjectType.Token,
      zoneId: 28,
      visibility: 1,
      ownerSeatId: 1,
      controllerSeatId: instanceId === 103 ? 2 : 1,
    })),
    persistentAnnotations: ids.slice(0, 4).map((id) => ({
      id,
      type: [AnnotationType.TemporaryPermanent],
      affectorId: id === 104 ? 171 : id,
      affectedIds: [id],
      details: [{ key: 'AbilityGrpId', valueInt32: [192424] }],
    })),
  })
  const board = buildBoardProjection(state, metadata, false)
  expect(board.pendingEffects.map(({ count, label }) => [count, label])).toEqual([
    [2, 'Sacrifice at end step'],
    [1, 'Sacrifice at end step'],
  ])
  expect(
    board.battlefield.map((card) => [card.instanceId, card.temporaryRemoval?.abilityGrpId]),
  ).toEqual([
    [101, 192424],
    [102, 192424],
    [104, undefined],
    [105, undefined],
  ])
  const expired = applyGsm(state, {
    type: GameStateType.Diff,
    gameStateId: 2,
    diffDeletedPersistentAnnotationIds: [101],
  })
  expect(
    buildBoardProjection(expired, metadata, false).battlefield[0]?.temporaryRemoval,
  ).toBeUndefined()
  expect(
    buildBoardProjection(expired, metadata, false).pendingEffects.map(({ count }) => count),
  ).toEqual([1, 1])
})

test('emblems remain distinct and inspectable for both owners without creator characteristics', () => {
  const board = buildBoardProjection(applyGsm(EMPTY_GAME_STATE, frame), metadata, false)
  expect(board.emblems.map((card) => card.instanceId)).toEqual([131, 132])
  expect(board.opponentEmblems.map((card) => card.instanceId)).toEqual([133])
  expect(board.emblems[0]).toMatchObject({
    name: 'Creator',
    typeLine: 'Emblem',
    rulesText: metadata.get(1000)!.abilities![9000]!.text,
    artwork: { imageUrl: '/creator.jpg' },
    manaCost: '',
    powerToughness: '',
    playableSpell: false,
    playableLand: false,
    playableActivation: false,
  })
  expect(board.emblems[1]!.rulesText).toBe('At your upkeep, draw a card.')
  expect(board.commandZone.map((card) => card.instanceId)).toEqual([134])
})

test('full refresh without the creator preserves the emblem and later ability text and source', () => {
  const initial = applyGsm(EMPTY_GAME_STATE, {
    ...frame,
    gameObjects: [
      ...frame.gameObjects!,
      { instanceId: 103, grpId: 1000, type: GameObjectType.Card },
    ],
  })
  const refreshed = applyGsm(initial, {
    ...frame,
    gameStateId: 2,
    zones: [...frame.zones!, { zoneId: 27, type: ZoneType.Stack, objectInstanceIds: [144] }],
    gameObjects: [
      ...frame.gameObjects!,
      {
        instanceId: 144,
        type: 3,
        grpId: 9000,
        objectSourceGrpId: 2,
        parentId: 131,
        zoneId: 27,
        ownerSeatId: 1,
        controllerSeatId: 1,
      },
    ],
  })
  expect(refreshed.tables.objects.has(103)).toBe(false)
  expect(objectLabel(131, refreshed.tables, metadata)).toBe('Creator emblem')
  expect(objectLabel(131, refreshed.tables, new Map(), 'Card')).toBe('Emblem')
  const board = buildBoardProjection(refreshed, metadata, false)
  expect(board.emblems[0]!.instanceId).toBe(131)
  expect(board.stack[0]).toMatchObject({
    name: 'Creator',
    rulesText: metadata.get(1000)!.abilities![9000]!.text,
    typeLine: 'Ability',
    sourceCard: { instanceId: 131, typeLine: 'Emblem' },
  })
})

test('missing emblem metadata stays explicitly an emblem without invented rules', () => {
  const board = buildBoardProjection(applyGsm(EMPTY_GAME_STATE, frame), new Map(), false)
  expect(board.emblems[0]).toMatchObject({
    name: 'Emblem',
    typeLine: 'Emblem',
    rulesText: '',
    artwork: undefined,
    powerToughness: '',
  })
})

test('the Ring shows only abilities present on the emblem, including after reselection', () => {
  const meta = new Map<number, CardMeta>([
    [
      87496,
      {
        grpId: 87496,
        name: 'The Ring',
        abilities: {
          169427: { text: 'Bearing' },
          169428: { text: 'Attack' },
          169429: { text: 'Block' },
        },
      },
    ],
  ])
  const ring = { ...emblem(131, 87496), uniqueAbilities: [{ id: 1, grpId: 169427 }] }
  const first = applyGsm(EMPTY_GAME_STATE, { ...frame, gameObjects: [ring] })
  expect(buildBoardProjection(first, meta, false).emblems[0]).toMatchObject({
    name: 'The Ring',
    ringAbilities: 1,
    rulesText: 'Bearing',
  })
  const second = applyGsm(first, {
    gameObjects: [
      { ...ring, uniqueAbilities: [...ring.uniqueAbilities, { id: 2, grpId: 169428 }] },
    ],
  })
  expect(buildBoardProjection(second, meta, false).emblems[0]).toMatchObject({
    instanceId: 131,
    ringAbilities: 2,
    rulesText: 'Bearing\nAttack',
  })
  expect(buildBoardProjection(first, new Map(), false).emblems[0]).toMatchObject({
    name: 'The Ring',
    ringAbilities: 1,
    rulesText: '',
  })
})

test('the monarch has a shield on the holder’s side alongside other emblems', () => {
  const board = buildBoardProjection(
    applyGsm(EMPTY_GAME_STATE, { ...frame, gameObjects: [emblem(131, 108720), emblem(132, 2000)] }),
    metadata,
    false,
  )
  expect(board.emblems.map((card) => card.instanceId)).toEqual([131, 132])
})

test('the monarch emblem stays on its displayed holder when the engine is ahead', () => {
  function monarchState(holder: number, gameStateId: number) {
    return applyGsm(EMPTY_GAME_STATE, {
      ...frame,
      gameStateId,
      gameObjects: [emblem(131, 108720, holder)],
      persistentAnnotations: [
        {
          id: 9,
          type: [AnnotationType.Designation],
          affectorId: holder,
          affectedIds: [holder],
          details: [{ key: 'DesignationType', valueInt32: [2] }],
        },
      ],
    })
  }
  const held = monarchState(1, 1)
  const taken = monarchState(2, 2)

  const lagged = buildBoardProjection(held, metadata, true, taken)
  expect(lagged.emblems.map((card) => card.instanceId)).toEqual([131])
  expect(lagged.opponentEmblems).toEqual([])
  expect(lagged.viewer.markers).toEqual([])

  const settled = buildBoardProjection(taken, metadata, false)
  expect(settled.emblems).toEqual([])
  expect(settled.opponentEmblems.map((card) => card.instanceId)).toEqual([131])
  expect(settled.opponent?.markers).toEqual([])
})

test('only a public face-up scheme in command is inspectable as an effect', () => {
  const scheme = {
    ...emblem(131),
    type: GameObjectType.Card,
    grpId: 1000,
    cardTypes: [CardType.Scheme],
  }
  const live = applyGsm(EMPTY_GAME_STATE, {
    ...frame,
    gameObjects: [
      scheme,
      { ...scheme, instanceId: 132, isFacedown: true },
      { ...scheme, instanceId: 133, visibility: 3 },
    ],
  })
  const board = buildBoardProjection(live, metadata, false)
  expect(board.pendingEffects).toMatchObject([
    { label: 'Scheme', source: { instanceId: 131, rulesText: 'Creator rules' } },
  ])
  expect(board.commandZone).toEqual([])
})
