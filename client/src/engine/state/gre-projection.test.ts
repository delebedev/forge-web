import { expect, test } from 'bun:test'
import { applyActions, applyGsm, EMPTY_GAME_STATE } from './gre-accumulator'
import { buildBoardProjection } from './gre-projection'
import type { CardMeta } from './gre-view-types'
import {
  ActionType,
  ManaColor,
  GameObjectType,
  GameStateType,
  GameStage,
  PlayerStatus,
  ResultType,
  Visibility,
  ZoneType,
  AnnotationType,
  type AnnotationInfo,
  type GameObjectInfo,
} from '../generated/gre'

test('standing changes keep their own public source and drop it when they end', () => {
  const meta = new Map<number, CardMeta>([
    [
      501,
      {
        grpId: 501,
        name: 'The Blackstaff of Waterdeep',
        abilities: { 90: { text: 'Animate an artifact.' } },
      },
    ],
    [502, { grpId: 502, name: 'Tough Cookie', abilities: { 91: { text: 'Animate a Food.' } } }],
    [503, { grpId: 503, name: 'Food' }],
    [504, { grpId: 504, name: 'Hopeful Initiate' }],
    [505, { grpId: 505, name: 'Claim the Firstborn' }],
    [506, { grpId: 506, name: 'Concealed source' }],
    [508, { grpId: 508, name: 'Kessig Wolf Run', abilities: { 92: { text: 'Pump a creature.' } } }],
    [509, { grpId: 509, name: 'Guardian Idol', abilities: { 93: { text: 'Animate this Idol.' } } }],
    [510, { grpId: 510, name: 'Grizzly Bears' }],
    [
      511,
      { grpId: 511, name: 'Dragon Mantle', abilities: { 94: { text: 'Pump this creature.' } } },
    ],
  ])
  const object = (instanceId: number, ownerSeatId = 1): GameObjectInfo => ({
    instanceId,
    grpId: instanceId + 400,
    type: GameObjectType.Card,
    visibility: Visibility.Public,
    ownerSeatId,
    controllerSeatId: 1,
    zoneId: 28,
  })
  const effect = (
    id: number,
    type: AnnotationType,
    affectorId: number,
    target: number,
    abilityGrpId?: number,
  ): AnnotationInfo => ({
    id,
    type: [type, AnnotationType.LayeredEffect],
    affectorId,
    affectedIds: [target],
    details: [
      { key: 'effect_id', valueInt32: [id + 100] },
      ...(abilityGrpId ? [{ key: 'sourceAbilityGRPID', valueInt32: [abilityGrpId] }] : []),
    ],
  })
  const active = applyGsm(EMPTY_GAME_STATE, {
    type: GameStateType.Full,
    gameStateId: 1,
    players: [{ systemSeatNumber: 1 }, { systemSeatNumber: 2 }],
    zones: [
      {
        zoneId: 28,
        type: ZoneType.Battlefield,
        objectInstanceIds: [101, 102, 103, 104, 108, 109, 110],
      },
      { zoneId: 33, type: ZoneType.Graveyard, objectInstanceIds: [105] },
      { zoneId: 29, type: ZoneType.Hand, objectInstanceIds: [106] },
    ],
    gameObjects: [
      object(101),
      { ...object(102), power: { value: 4 }, toughness: { value: 4 } },
      { ...object(103), power: { value: 4 }, toughness: { value: 4 } },
      object(104, 2),
      { ...object(105), zoneId: 33 },
      { ...object(106), visibility: Visibility.Private, viewers: [1], zoneId: 29 },
      object(108),
      object(109),
      { ...object(110), uniqueAbilities: [{ grpId: 94 }] },
    ],
    annotations: [
      {
        type: [AnnotationType.ObjectIdChanged],
        details: [
          { key: 'orig_id', valueInt32: [107] },
          { key: 'new_id', valueInt32: [105] },
        ],
      },
    ],
    persistentAnnotations: [
      effect(21, AnnotationType.ModifiedType, 101, 102, 90),
      effect(22, AnnotationType.ModifiedPower, 101, 102, 90),
      effect(23, AnnotationType.ModifiedType, 102, 103, 91),
      effect(24, AnnotationType.ControllerChanged, 107, 104),
      effect(25, AnnotationType.ModifiedType, 106, 104),
      { ...effect(26, AnnotationType.ModifiedType, 101, 104), excludedSeatIds: [1] },
      {
        id: 27,
        type: [AnnotationType.TargetSpec],
        affectorId: 101,
        affectedIds: [102],
        details: [{ key: 'abilityGrpId', valueInt32: [90] }],
      },
      {
        id: 28,
        type: [AnnotationType.TargetSpec],
        affectorId: 102,
        affectedIds: [103],
        details: [{ key: 'abilityGrpId', valueInt32: [90] }],
      },
      // A boost can fall back to the affected object without naming its actual source.
      effect(29, AnnotationType.ModifiedPower, 104, 104, 92),
      effect(30, AnnotationType.ModifiedType, 109, 109, 93),
      effect(31, AnnotationType.ModifiedPower, 110, 110, 94),
    ],
  })
  const board = buildBoardProjection(active, meta, false)
  const view = (id: number) => board.battlefield.find((card) => card.instanceId === id)
  expect(view(102)?.permanentEffects).toMatchObject([
    {
      source: {
        instanceId: 101,
        name: 'The Blackstaff of Waterdeep',
        text: 'Animate an artifact.',
      },
      changes: ['types', 'stats'],
      targeted: true,
    },
  ])
  expect(view(103)?.permanentEffects?.[0]?.targeted).toBeUndefined()
  expect(board.targetArrows).toEqual([])
  expect(view(103)?.permanentEffects).toMatchObject([
    {
      source: { instanceId: 102, name: 'Tough Cookie', text: 'Animate a Food.' },
      changes: ['types'],
    },
  ])
  expect(view(104)?.permanentEffects).toHaveLength(1)
  expect(view(104)).toMatchObject({
    controllerSeatId: 1,
    ownerSeatId: 2,
    permanentEffects: [
      {
        source: { instanceId: 105, name: 'Claim the Firstborn' },
        changes: ['control'],
      },
    ],
  })
  expect(view(109)?.permanentEffects).toMatchObject([
    { source: { instanceId: 109, name: 'Guardian Idol', text: 'Animate this Idol.' } },
  ])
  expect(view(110)?.permanentEffects).toMatchObject([
    { source: { instanceId: 110, name: 'Grizzly Bears', text: 'Pump this creature.' } },
  ])
  const cold = buildBoardProjection({ ...active, idChain: EMPTY_GAME_STATE.idChain }, meta, false)
  const controlled = cold.battlefield.find((card) => card.instanceId === 104)
  expect(controlled).toMatchObject({ ownerSeatId: 2, controllerSeatId: 1 })
  expect(controlled?.permanentEffects).toBeUndefined()

  const expired = applyGsm(active, {
    type: GameStateType.Diff,
    gameStateId: 2,
    gameObjects: [{ ...object(104, 2), controllerSeatId: 2 }],
    diffDeletedPersistentAnnotationIds: [21, 22, 24],
  })
  const settled = buildBoardProjection(expired, meta, false)
  expect(
    settled.battlefield.find((card) => card.instanceId === 102)?.permanentEffects,
  ).toBeUndefined()
  expect(
    settled.battlefield.find((card) => card.instanceId === 103)?.permanentEffects,
  ).toHaveLength(1)
  const returned = settled.opponentBattlefield.find((card) => card.instanceId === 104)
  expect(returned?.controllerSeatId).toBe(2)
  expect(returned?.ownerSeatId).toBeUndefined()
  expect(returned?.permanentEffects).toBeUndefined()
  expect(
    buildBoardProjection(active, new Map(), false).battlefield.find(
      (card) => card.instanceId === 104,
    )?.permanentEffects,
  ).toBeUndefined()
})

test('opponent hand requires current viewer permission even while presentation retains known identities', () => {
  const shown = applyGsm(EMPTY_GAME_STATE, {
    type: GameStateType.Full,
    gameStateId: 1,
    players: [{ systemSeatNumber: 1 }, { systemSeatNumber: 2 }],
    zones: [
      { zoneId: 32, type: ZoneType.Hand, ownerSeatId: 2, objectInstanceIds: [101, 102, 103, 104] },
    ],
    gameObjects: [
      {
        instanceId: 101,
        grpId: 501,
        type: GameObjectType.Card,
        zoneId: 32,
        ownerSeatId: 2,
        visibility: 1,
      },
      {
        instanceId: 102,
        grpId: 502,
        type: GameObjectType.Card,
        zoneId: 32,
        ownerSeatId: 2,
        visibility: 2,
        viewers: [1, 2],
      },
      {
        instanceId: 103,
        grpId: 503,
        type: GameObjectType.Card,
        zoneId: 32,
        ownerSeatId: 2,
        visibility: 2,
        viewers: [2],
      },
      { instanceId: 104, grpId: 504, type: GameObjectType.Card, zoneId: 32, ownerSeatId: 2 },
    ],
  })
  expect(
    buildBoardProjection(shown, new Map(), false).opponentHand.map((card) => card.instanceId),
  ).toEqual([101, 102])
  expect(buildBoardProjection(shown, new Map(), false).opponent?.handCount).toBe(4)
  const withdrawn = applyGsm(shown, {
    gameStateId: 2,
    gameObjects: [
      {
        instanceId: 101,
        grpId: 501,
        type: GameObjectType.Card,
        zoneId: 32,
        ownerSeatId: 2,
        visibility: 2,
        viewers: [2],
      },
      {
        instanceId: 102,
        grpId: 502,
        type: GameObjectType.Card,
        zoneId: 32,
        ownerSeatId: 2,
        visibility: 2,
        viewers: [2],
      },
    ],
  })
  expect(buildBoardProjection(shown, new Map(), false, withdrawn).opponentHand).toEqual([])
  expect(buildBoardProjection(shown, new Map(), true, shown, [], withdrawn).opponentHand).toEqual(
    [],
  )
  expect(
    buildBoardProjection(withdrawn, new Map(), true, withdrawn, [], shown).opponentHand,
  ).toEqual([])
  const concealed = applyGsm(shown, {
    gameStateId: 5,
    gameObjects: [101, 102].map((instanceId) => ({
      instanceId,
      type: GameObjectType.Card,
      zoneId: 32,
      ownerSeatId: 2,
      controllerSeatId: 2,
      visibility: 3,
    })),
  })
  expect(buildBoardProjection(shown, new Map(), false, concealed).opponentHand).toEqual([])
  expect(buildBoardProjection(concealed, new Map(), false).opponent?.handCount).toBe(4)
  expect(concealed.tables.objects.get(101)?.grpId).toBeUndefined()
  const restored = applyGsm(withdrawn, {
    type: GameStateType.Full,
    gameStateId: 4,
    players: [{ systemSeatNumber: 1 }, { systemSeatNumber: 2 }],
    zones: [
      { zoneId: 32, type: ZoneType.Hand, ownerSeatId: 2, objectInstanceIds: [101, 102, 103, 104] },
    ],
  })
  expect(buildBoardProjection(restored, new Map(), false).opponentHand).toEqual([])
  expect(buildBoardProjection(restored, new Map(), false).opponent?.handCount).toBe(4)
  const removed = applyGsm(shown, { gameStateId: 3, diffDeletedInstanceIds: [101, 102] })
  expect(buildBoardProjection(shown, new Map(), false, removed).opponentHand).toEqual([])
  expect(buildBoardProjection(EMPTY_GAME_STATE, new Map(), false).opponentHand).toEqual([])
})

test('a hand an effect shows is readable until its views leave, and only for the player shown', () => {
  const view = (instanceId: number, grpId: number, zoneId = 32): GameObjectInfo => ({
    instanceId,
    grpId,
    type: GameObjectType.RevealedCard,
    zoneId,
    ownerSeatId: 2,
    visibility: 2,
    viewers: [1],
  })
  const shown = applyGsm(EMPTY_GAME_STATE, {
    type: GameStateType.Full,
    gameStateId: 1,
    players: [{ systemSeatNumber: 1 }, { systemSeatNumber: 2 }],
    zones: [
      { zoneId: 32, type: ZoneType.Hand, ownerSeatId: 2, objectInstanceIds: [101, 102, 103] },
      { zoneId: 33, type: ZoneType.Library, ownerSeatId: 2, objectInstanceIds: [104] },
      {
        zoneId: 19,
        type: ZoneType.Revealed,
        ownerSeatId: 2,
        objectInstanceIds: [201, 202, 203, 204],
      },
    ],
    gameObjects: [
      // Known before the look, so its view must not list it twice.
      {
        instanceId: 101,
        grpId: 501,
        type: GameObjectType.Card,
        zoneId: 32,
        ownerSeatId: 2,
        visibility: 2,
        viewers: [1, 2],
      },
      view(201, 501),
      view(202, 501),
      view(203, 502),
      view(204, 503, 33),
    ],
  })
  const hand = (state: typeof shown) =>
    buildBoardProjection(state, new Map(), false).opponentHand.map((card) => card.instanceId)
  expect(hand({ ...shown, viewerSeatId: 1 })).toEqual([101, 202, 203])
  expect(hand({ ...shown, viewerSeatId: 3 })).toEqual([])
  const ended = applyGsm(shown, {
    gameStateId: 2,
    zones: [{ zoneId: 19, type: ZoneType.Revealed, ownerSeatId: 2, objectInstanceIds: [] }],
  })
  expect(hand({ ...ended, viewerSeatId: 1 })).toEqual([101])
})

test('a card revealed from a hand and discarded in the same update is not listed there', () => {
  const view = (instanceId: number, grpId: number): GameObjectInfo => ({
    instanceId,
    grpId,
    type: GameObjectType.RevealedCard,
    zoneId: 32,
    ownerSeatId: 2,
    visibility: Visibility.Public,
  })
  const row = (id: number, viewId: number, zoneId: number): AnnotationInfo => ({
    id,
    type: [AnnotationType.CardRevealed],
    affectorId: 300,
    affectedIds: [viewId],
    details: [{ key: 'source_zone', valueInt32: [zoneId] }],
  })
  const revealed = applyGsm(EMPTY_GAME_STATE, {
    type: GameStateType.Full,
    gameStateId: 1,
    players: [{ systemSeatNumber: 1 }, { systemSeatNumber: 2 }],
    zones: [
      { zoneId: 32, type: ZoneType.Hand, ownerSeatId: 2, objectInstanceIds: [102, 103] },
      { zoneId: 37, type: ZoneType.Graveyard, ownerSeatId: 2, objectInstanceIds: [104] },
      { zoneId: 19, type: ZoneType.Revealed, ownerSeatId: 2, objectInstanceIds: [201, 202, 203] },
    ],
    gameObjects: [view(201, 501), view(202, 502), view(203, 503)],
    persistentAnnotations: [row(1, 201, 37), row(2, 202, 32), row(3, 203, 32)],
  })
  const board = buildBoardProjection({ ...revealed, viewerSeatId: 1 }, new Map(), false)
  expect(board.opponentHand.map((card) => card.instanceId)).toEqual([202, 203])
})

test('reports the current raw stack while card presentation trails', () => {
  const shown = applyGsm(EMPTY_GAME_STATE, {
    type: GameStateType.Full,
    gameStateId: 1,
    zones: [{ zoneId: 40, type: ZoneType.Stack, ownerSeatId: 0, objectInstanceIds: [] }],
  })
  const current = applyGsm(shown, {
    gameStateId: 2,
    zones: [{ zoneId: 40, type: ZoneType.Stack, ownerSeatId: 0, objectInstanceIds: [] }],
    gameObjects: [
      {
        instanceId: 300,
        grpId: 900,
        type: GameObjectType.Ability,
        zoneId: 40,
        ownerSeatId: 1,
        controllerSeatId: 1,
      },
    ],
  })

  const board = buildBoardProjection(shown, new Map(), false, current)

  expect(board.stack).toEqual([])
  expect(board.stackCount).toBe(1)
  const visible = buildBoardProjection(current, new Map(), false)
  expect(visible.stack.map((card) => card.instanceId)).toEqual([300])
  expect(visible.stackCount).toBe(1)
})

test('projects the current legal command-zone cast after an instance change', () => {
  const shown = applyGsm(EMPTY_GAME_STATE, {
    type: GameStateType.Full,
    gameStateId: 1,
    zones: [{ zoneId: 70, type: ZoneType.Command, ownerSeatId: 1, objectInstanceIds: [100] }],
    gameObjects: [
      {
        instanceId: 100,
        grpId: 900,
        type: GameObjectType.Card,
        ownerSeatId: 1,
        controllerSeatId: 1,
        zoneId: 70,
      },
    ],
  })
  const current = applyGsm(shown, {
    gameStateId: 2,
    zones: [{ zoneId: 70, type: ZoneType.Command, ownerSeatId: 1, objectInstanceIds: [101, 102] }],
    gameObjects: [
      {
        instanceId: 101,
        grpId: 900,
        type: GameObjectType.Card,
        ownerSeatId: 1,
        controllerSeatId: 1,
        zoneId: 71,
      },
      {
        instanceId: 102,
        grpId: 901,
        type: GameObjectType.Card,
        ownerSeatId: 1,
        controllerSeatId: 1,
        zoneId: 71,
      },
    ],
  })
  const withActions = applyActions(current, {
    msgId: 3,
    actionsAvailableReq: {
      actions: [{ actionType: ActionType.Cast, instanceId: 101, grpId: 900 }],
    },
  })

  const board = buildBoardProjection(
    shown,
    new Map([
      [900, { grpId: 900, name: 'Commander' }],
      [901, { grpId: 901, name: 'Inert card' }],
    ]),
    false,
    withActions,
  )

  expect(board.nonHandActionCards).toHaveLength(1)
  expect(board.nonHandActionCards[0]).toMatchObject({
    card: { instanceId: 101, name: 'Commander' },
    action: {
      instanceId: 101,
      zoneType: ZoneType.Command,
      label: 'Cast Commander from command zone',
    },
  })
  expect(board.commandZone.map((card) => card.instanceId)).toEqual([101, 102])
})

test('keeps an unavailable commander visible and excludes other command-zone objects when designated', () => {
  const state = applyGsm(EMPTY_GAME_STATE, {
    type: GameStateType.Full,
    gameStateId: 1,
    zones: [
      { zoneId: 70, type: ZoneType.Command, ownerSeatId: 0, objectInstanceIds: [100, 101, 200] },
    ],
    gameObjects: [
      {
        instanceId: 100,
        grpId: 900,
        type: GameObjectType.Card,
        ownerSeatId: 1,
        controllerSeatId: 1,
        zoneId: 70,
      },
      {
        instanceId: 101,
        grpId: 901,
        type: GameObjectType.Card,
        ownerSeatId: 1,
        controllerSeatId: 1,
        zoneId: 70,
      },
      {
        instanceId: 200,
        grpId: 902,
        type: GameObjectType.Card,
        ownerSeatId: 2,
        controllerSeatId: 2,
        zoneId: 70,
      },
    ],
    persistentAnnotations: [
      {
        id: 1,
        type: [45],
        affectorId: 100,
        affectedIds: [100],
        details: [{ key: 'DesignationType', valueInt32: [1] }],
      },
      {
        id: 2,
        type: [45],
        affectorId: 1,
        affectedIds: [1],
        details: [{ key: 'DesignationType', valueInt32: [1] }],
      },
    ],
  })
  const meta = new Map([
    [900, { grpId: 900, name: 'Commander' }],
    [901, { grpId: 901, name: 'Other command object' }],
    [902, { grpId: 902, name: 'Opponent commander' }],
  ])

  const inactive = {
    actionType: ActionType.Cast,
    instanceId: 100,
    grpId: 900,
    manaCost: [
      { color: [ManaColor.White], count: 1 },
      { color: [ManaColor.Generic], count: 2 },
    ],
  }
  const noActions = applyActions(state, {
    msgId: 2,
    actionsAvailableReq: { actions: [], inactiveActions: [inactive] },
  })
  const board = buildBoardProjection(state, meta, false, noActions)
  expect(board.commandZone).toHaveLength(1)
  expect(board.commandZone[0]).toMatchObject({
    instanceId: 100,
    name: 'Commander',
    playableSpell: false,
    inactiveCastCost: '{2}{W}',
  })
  expect(board.nonHandActionCards).toEqual([])

  expect(board.legalActions).toEqual([])
  const stale = { ...noActions, gameStateId: noActions.gameStateId + 1 }
  expect(buildBoardProjection(stale, meta, false).commandZone[0]?.inactiveCastCost).toBeUndefined()
  const multiple = applyActions(state, {
    actionsAvailableReq: { inactiveActions: [inactive, { ...inactive, alternativeGrpId: 149 }] },
  })
  expect(
    buildBoardProjection(multiple, meta, false).commandZone[0]?.inactiveCastCost,
  ).toBeUndefined()
  const next = applyActions(noActions, { actionsAvailableReq: { actions: [inactive] } })
  expect(buildBoardProjection(next, meta, false).commandZone[0]?.inactiveCastCost).toBeUndefined()
  const inFlight = buildBoardProjection(state, meta, true, next)
  expect(inFlight.commandZone[0]?.inactiveCastCost).toBe('{2}{W}')
  // A second use of the card leaves the choice to the menu, before and during a submission.
  const ability = { actionType: ActionType.Activate, instanceId: 100, grpId: 900, abilityGrpId: 7 }
  const twoUses = applyActions(noActions, { actionsAvailableReq: { actions: [inactive, ability] } })
  for (const pending of [false, true]) {
    expect(
      buildBoardProjection(state, meta, pending, twoUses).commandZone[0]?.inactiveCastCost,
    ).toBeUndefined()
  }
  expect(inFlight.commandZone.map((card) => card.instanceId)).toEqual([100])
  expect(inFlight.nonHandActionCards).toEqual([])
})

test('removes a cast commander and shows the returned object identity', () => {
  const initial = applyGsm(EMPTY_GAME_STATE, {
    type: GameStateType.Full,
    gameStateId: 1,
    zones: [{ zoneId: 70, type: ZoneType.Command, ownerSeatId: 0, objectInstanceIds: [100] }],
    gameObjects: [
      {
        instanceId: 100,
        grpId: 900,
        type: GameObjectType.Card,
        ownerSeatId: 1,
        controllerSeatId: 1,
        zoneId: 70,
      },
    ],
    persistentAnnotations: [
      {
        id: 1,
        type: [45],
        affectorId: 100,
        affectedIds: [100],
        details: [{ key: 'DesignationType', valueInt32: [1] }],
      },
    ],
  })
  const cast = applyGsm(initial, {
    gameStateId: 2,
    zones: [{ zoneId: 70, type: ZoneType.Command, ownerSeatId: 0, objectInstanceIds: [] }],
    diffDeletedInstanceIds: [100],
    diffDeletedPersistentAnnotationIds: [1],
  })
  const returned = applyGsm(cast, {
    gameStateId: 3,
    zones: [{ zoneId: 70, type: ZoneType.Command, ownerSeatId: 0, objectInstanceIds: [300] }],
    gameObjects: [
      {
        instanceId: 300,
        grpId: 900,
        type: GameObjectType.Card,
        ownerSeatId: 1,
        controllerSeatId: 1,
        zoneId: 70,
      },
    ],
    persistentAnnotations: [
      {
        id: 3,
        type: [45],
        affectorId: 300,
        affectedIds: [300],
        details: [{ key: 'DesignationType', valueInt32: [1] }],
      },
    ],
  })
  const meta = new Map([[900, { grpId: 900, name: 'Commander' }]])

  expect(
    buildBoardProjection(initial, meta, false).commandZone.map((card) => card.instanceId),
  ).toEqual([100])
  expect(buildBoardProjection(cast, meta, false).commandZone).toEqual([])
  expect(
    buildBoardProjection(returned, meta, false).commandZone.map((card) => card.instanceId),
  ).toEqual([300])
})

test('shows dungeon progress as an emblem tile without duplicating the command-zone card', () => {
  const state = applyGsm(EMPTY_GAME_STATE, {
    type: GameStateType.Full,
    gameStateId: 1,
    zones: [{ zoneId: 70, type: ZoneType.Command, ownerSeatId: 0, objectInstanceIds: [401] }],
    gameObjects: [
      {
        instanceId: 401,
        grpId: 78769,
        type: GameObjectType.Card,
        ownerSeatId: 1,
        controllerSeatId: 1,
        zoneId: 70,
      },
    ],
    persistentAnnotations: [
      {
        id: 609,
        type: [86],
        affectorId: 1,
        affectedIds: [1],
        details: [
          { key: 'CurrentDungeon', valueInt32: [78769] },
          { key: 'CurrentDungeonZCID', valueInt32: [401] },
          { key: 'CurrentRoom', valueInt32: [146074] },
          { key: 'AllDungeonsCompleted' },
        ],
      },
    ],
  })
  const meta = new Map([
    [
      78769,
      {
        grpId: 78769,
        name: 'Lost Mine of Phandelver',
        types: 'Dungeon',
        imageUrl: 'https://cards.scryfall.io/normal/front/dungeon.jpg',
        abilities: {
          146074: { text: 'Goblin Lair — Create a Goblin token.', roomName: 'Goblin Lair' },
        },
      },
    ],
  ])
  const board = buildBoardProjection(state, meta, false)

  expect(board.commandZone).toEqual([])
  expect(board.dungeon).toMatchObject({ name: 'Lost Mine of Phandelver', room: 'Goblin Lair' })
  expect(board.dungeonCard).toMatchObject({
    instanceId: 401,
    typeLine: 'Dungeon',
    artwork: { imageUrl: 'https://cards.scryfall.io/normal/front/dungeon.jpg' },
  })
})

test('projects only the current library top authorized for the viewer', () => {
  const meta = new Map([
    [900, { grpId: 900, name: 'Command Tower' }],
    [901, { grpId: 901, name: 'Forest' }],
  ])
  const authorized = applyGsm(EMPTY_GAME_STATE, {
    type: GameStateType.Full,
    gameStateId: 1,
    zones: [{ zoneId: 30, type: ZoneType.Library, ownerSeatId: 1, objectInstanceIds: [100, 101] }],
    gameObjects: [
      {
        instanceId: 100,
        grpId: 900,
        type: GameObjectType.Card,
        ownerSeatId: 1,
        zoneId: 30,
        visibility: 2,
        viewers: [1],
      },
      {
        instanceId: 101,
        grpId: 901,
        type: GameObjectType.Card,
        ownerSeatId: 1,
        zoneId: 30,
        visibility: 3,
      },
    ],
  })
  expect(buildBoardProjection(authorized, meta, false).libraryTop).toMatchObject({
    instanceId: 100,
    name: 'Command Tower',
  })

  const playable = applyActions(authorized, {
    actionsAvailableReq: {
      actions: [{ actionType: ActionType.Cast, instanceId: 100, grpId: 900 }],
    },
  })
  expect(buildBoardProjection(playable, meta, false).nonHandActionCards).toMatchObject([
    {
      card: { instanceId: 100 },
      action: { zoneType: ZoneType.Library, label: 'Cast Command Tower from library' },
    },
  ])
  expect(buildBoardProjection(playable, meta, true).nonHandActionCards).toEqual([])

  const drawn = applyGsm(authorized, {
    gameStateId: 2,
    zones: [{ zoneId: 30, type: ZoneType.Library, ownerSeatId: 1, objectInstanceIds: [101] }],
    gameObjects: [
      {
        instanceId: 101,
        grpId: 901,
        type: GameObjectType.Card,
        ownerSeatId: 1,
        zoneId: 30,
        visibility: 2,
        viewers: [1],
      },
    ],
  })
  expect(buildBoardProjection(drawn, meta, false).libraryTop).toMatchObject({
    instanceId: 101,
    name: 'Forest',
  })

  const permissionRemoved = applyGsm(drawn, {
    gameStateId: 3,
    gameObjects: [
      {
        instanceId: 101,
        grpId: 901,
        type: GameObjectType.Card,
        ownerSeatId: 1,
        zoneId: 30,
        visibility: 3,
        viewers: [],
      },
    ],
  })
  expect(buildBoardProjection(permissionRemoved, meta, false).libraryTop).toBeNull()

  const wrongViewer = applyGsm(EMPTY_GAME_STATE, {
    type: GameStateType.Full,
    gameStateId: 1,
    zones: [{ zoneId: 30, type: ZoneType.Library, ownerSeatId: 1, objectInstanceIds: [100] }],
    gameObjects: [
      {
        instanceId: 100,
        grpId: 900,
        type: GameObjectType.Card,
        ownerSeatId: 1,
        zoneId: 30,
        visibility: 2,
        viewers: [2],
      },
    ],
  })
  expect(buildBoardProjection(wrongViewer, meta, false).libraryTop).toBeNull()
})

test("projects the opponent's library top only while it is revealed to the viewer", () => {
  const meta = new Map([
    [900, { grpId: 900, name: 'Craw Wurm' }],
    [901, { grpId: 901, name: 'Mountain' }],
    [902, { grpId: 902, name: 'Forest' }],
  ])
  const library = (top: number) => ({
    instanceId: top,
    grpId: top + 800,
    type: GameObjectType.Card,
    ownerSeatId: 2,
    zoneId: 31,
  })
  const hidden = applyGsm(EMPTY_GAME_STATE, {
    type: GameStateType.Full,
    gameStateId: 1,
    players: [
      { systemSeatNumber: 1, lifeTotal: 20 },
      { systemSeatNumber: 2, lifeTotal: 20 },
    ],
    zones: [
      { zoneId: 30, type: ZoneType.Library, ownerSeatId: 1, objectInstanceIds: [102] },
      { zoneId: 31, type: ZoneType.Library, ownerSeatId: 2, objectInstanceIds: [100, 101] },
    ],
    gameObjects: [
      { ...library(102), ownerSeatId: 1, zoneId: 30, visibility: 2, viewers: [1] },
      { ...library(100), visibility: 3 },
      { ...library(101), visibility: 3 },
    ],
  })
  const hiddenBoard = buildBoardProjection(hidden, meta, false)
  expect(hiddenBoard.opponentSeatId).toBe(2)
  expect(hiddenBoard.libraryTop).toMatchObject({ instanceId: 102, name: 'Forest' })
  expect(hiddenBoard.opponentLibraryTop).toBeNull()

  const revealed = applyGsm(hidden, {
    gameStateId: 2,
    gameObjects: [{ ...library(100), visibility: 2, viewers: [1] }],
  })
  expect(buildBoardProjection(revealed, meta, false).opponentLibraryTop).toMatchObject({
    instanceId: 100,
    name: 'Craw Wurm',
  })

  const drawn = applyGsm(revealed, {
    gameStateId: 3,
    zones: [{ zoneId: 31, type: ZoneType.Library, ownerSeatId: 2, objectInstanceIds: [101] }],
    gameObjects: [{ ...library(101), visibility: 2, viewers: [1] }],
  })
  expect(buildBoardProjection(drawn, meta, false).opponentLibraryTop).toMatchObject({
    instanceId: 101,
    name: 'Mountain',
  })

  const ownerOnly = applyGsm(drawn, {
    gameStateId: 4,
    gameObjects: [{ ...library(101), visibility: 2, viewers: [2] }],
  })
  expect(buildBoardProjection(ownerOnly, meta, false).opponentLibraryTop).toBeNull()
})

test('control changes move one permanent between battlefields without hiding a distinct copy', () => {
  const permanent = {
    instanceId: 100,
    grpId: 900,
    type: GameObjectType.Card,
    zoneId: 20,
    ownerSeatId: 2,
    controllerSeatId: 2,
  }
  let state = applyGsm(EMPTY_GAME_STATE, {
    type: GameStateType.Full,
    gameStateId: 1,
    players: [{ systemSeatNumber: 1 }, { systemSeatNumber: 2 }],
    zones: [
      { zoneId: 20, type: ZoneType.Battlefield, ownerSeatId: 0, objectInstanceIds: [100, 101] },
    ],
    gameObjects: [
      permanent,
      { ...permanent, instanceId: 101, ownerSeatId: 1, controllerSeatId: 1 },
    ],
  })

  for (const controllerSeatId of [2, 1, 2]) {
    state = applyGsm(state, {
      gameStateId: state.gameStateId + 1,
      gameObjects: [{ ...permanent, controllerSeatId }],
    })
    const board = buildBoardProjection(state, new Map(), false)
    expect(board.battlefield.map((card) => card.instanceId)).toEqual(
      controllerSeatId === 1 ? [100, 101] : [101],
    )
    expect(board.opponentBattlefield.map((card) => card.instanceId)).toEqual(
      controllerSeatId === 2 ? [100] : [],
    )
  }
})

test('phased-out actions cannot shift an adjacent public-zone action card', () => {
  const state = applyActions(
    applyGsm(EMPTY_GAME_STATE, {
      type: GameStateType.Full,
      gameStateId: 1,
      zones: [
        { zoneId: 28, type: ZoneType.Battlefield, objectInstanceIds: [442] },
        { zoneId: 70, type: ZoneType.Command, ownerSeatId: 1, objectInstanceIds: [443] },
      ],
      gameObjects: [
        { instanceId: 442, grpId: 901, zoneId: 12, ownerSeatId: 1, controllerSeatId: 1 },
        { instanceId: 443, grpId: 902, zoneId: 70, ownerSeatId: 1, controllerSeatId: 1 },
      ],
    }),
    {
      actionsAvailableReq: {
        actions: [
          { actionType: ActionType.Cast, instanceId: 442, grpId: 901 },
          { actionType: ActionType.Cast, instanceId: 443, grpId: 902 },
        ],
      },
    },
  )
  const board = buildBoardProjection(state, new Map(), false)
  expect(board.battlefield[0]).toMatchObject({
    instanceId: 442,
    phasedOut: true,
    playableSpell: false,
  })
  expect(board.nonHandActionCards).toHaveLength(1)
  expect(board.nonHandActionCards[0]).toMatchObject({
    card: { instanceId: 443 },
    action: { instanceId: 443 },
  })
})

test('a controlled opponent hand card with an offered action joins the non-hand actions', () => {
  const state = applyGsm(EMPTY_GAME_STATE, {
    type: GameStateType.Full,
    gameStateId: 1,
    players: [{ systemSeatNumber: 1 }, { systemSeatNumber: 2 }],
    zones: [
      { zoneId: 31, type: ZoneType.Hand, ownerSeatId: 1, objectInstanceIds: [10] },
      { zoneId: 35, type: ZoneType.Hand, ownerSeatId: 2, objectInstanceIds: [20, 21] },
    ],
    gameObjects: [
      { instanceId: 10, grpId: 600, type: GameObjectType.Card, zoneId: 31, ownerSeatId: 1 },
      ...[20, 21].map((instanceId): GameObjectInfo => ({
        instanceId,
        grpId: 600 + instanceId,
        type: GameObjectType.Card,
        zoneId: 35,
        ownerSeatId: 2,
        controllerSeatId: 2,
        visibility: 2,
        viewers: [2, 1],
      })),
    ],
  })
  const meta = new Map([
    [600, { grpId: 600, name: 'Own card' }],
    [620, { grpId: 620, name: 'Grizzly Bears' }],
    [621, { grpId: 621, name: 'Inert card' }],
  ])
  const withActions = applyActions(state, {
    msgId: 2,
    actionsAvailableReq: {
      actions: [
        { actionType: ActionType.Cast, instanceId: 10, grpId: 600 },
        { actionType: ActionType.Cast, instanceId: 20, grpId: 620 },
      ],
    },
  })

  const board = buildBoardProjection(withActions, meta, false)
  expect(board.nonHandActionCards.map(({ card }) => card.instanceId)).toEqual([20])
  expect(board.nonHandActionCards[0]?.action.zoneType).toBe(ZoneType.Hand)
  expect(board.hand.map((card) => card.instanceId)).toEqual([10])

  const noActions = applyActions(state, { msgId: 3, actionsAvailableReq: { actions: [] } })
  expect(buildBoardProjection(noActions, meta, false).nonHandActionCards).toEqual([])
})

test('a cast by a keyword that an effect gives a card names that keyword', () => {
  const state = applyActions(
    applyGsm(EMPTY_GAME_STATE, {
      type: GameStateType.Full,
      gameStateId: 1,
      zones: [{ zoneId: 33, type: ZoneType.Graveyard, ownerSeatId: 1, objectInstanceIds: [111] }],
      gameObjects: [
        { instanceId: 111, grpId: 900, zoneId: 33, ownerSeatId: 1, controllerSeatId: 1 },
      ],
      persistentAnnotations: [
        {
          id: 1,
          type: [AnnotationType.DynamicAbility],
          affectedIds: [111],
          details: [
            { key: 'grpid', valueInt32: [1000001] },
            { key: 'base_grpid', valueInt32: [35] },
          ],
        },
      ],
    }),
    {
      actionsAvailableReq: {
        actions: [
          { actionType: ActionType.Cast, instanceId: 111, grpId: 900, alternativeGrpId: 1000001 },
        ],
      },
    },
  )
  const meta = new Map([[900, { grpId: 900, name: 'Think Twice' }]])
  expect(buildBoardProjection(state, meta, false).legalActions).toMatchObject([
    { keyword: 'Flashback', label: 'Cast Think Twice (Flashback) from graveyard' },
  ])
})

function commanderRow(id: number, affected: number, costIncrease: number): AnnotationInfo {
  return {
    id,
    type: [AnnotationType.Designation],
    affectedIds: [affected],
    details: [
      { key: 'DesignationType', valueInt32: [1] },
      { key: 'CostIncrease', valueInt32: [costIncrease] },
    ],
  }
}

test("projects both seats' commanders with the tax from their Commander rows", () => {
  const state = applyGsm(EMPTY_GAME_STATE, {
    type: GameStateType.Full,
    gameStateId: 1,
    players: [{ systemSeatNumber: 1 }, { systemSeatNumber: 2 }],
    zones: [{ zoneId: 26, type: ZoneType.Command, ownerSeatId: 0, objectInstanceIds: [105, 113] }],
    gameObjects: [
      {
        instanceId: 105,
        grpId: 900,
        type: GameObjectType.Card,
        ownerSeatId: 1,
        controllerSeatId: 1,
        zoneId: 26,
      },
      {
        instanceId: 113,
        grpId: 901,
        type: GameObjectType.Card,
        ownerSeatId: 2,
        controllerSeatId: 2,
        zoneId: 26,
      },
    ],
    persistentAnnotations: [
      commanderRow(1, 1, 0),
      commanderRow(2, 105, 0),
      commanderRow(3, 2, 4),
      commanderRow(4, 113, 4),
    ],
  })
  const meta = new Map([
    [900, { grpId: 900, name: 'Arabella, Abandoned Doll' }],
    [901, { grpId: 901, name: 'Kenrith, the Returned King' }],
  ])
  const board = buildBoardProjection({ ...state, viewerSeatId: 1 }, meta, false)

  expect(board.commandZone.map((card) => [card.name, card.commanderTax])).toEqual([
    ['Arabella, Abandoned Doll', undefined],
  ])
  expect(board.opponentCommandZone.map((card) => [card.name, card.commanderTax])).toEqual([
    ['Kenrith, the Returned King', 4],
  ])
  expect(board.commanderGame).toBe(true)
})

test("shows the opponent's commander again under its new id with the higher tax", () => {
  const object = (instanceId: number, zoneId: number) => ({
    instanceId,
    grpId: 901,
    type: GameObjectType.Card,
    ownerSeatId: 2,
    controllerSeatId: 2,
    zoneId,
  })
  const initial = applyGsm(EMPTY_GAME_STATE, {
    type: GameStateType.Full,
    gameStateId: 1,
    players: [{ systemSeatNumber: 1 }, { systemSeatNumber: 2 }],
    zones: [
      { zoneId: 26, type: ZoneType.Command, ownerSeatId: 0, objectInstanceIds: [113] },
      { zoneId: 28, type: ZoneType.Battlefield, ownerSeatId: 0, objectInstanceIds: [] },
    ],
    gameObjects: [object(113, 26)],
    persistentAnnotations: [commanderRow(1, 113, 2)],
  })
  const onBattlefield = applyGsm(initial, {
    gameStateId: 2,
    zones: [
      { zoneId: 26, type: ZoneType.Command, ownerSeatId: 0, objectInstanceIds: [] },
      { zoneId: 28, type: ZoneType.Battlefield, ownerSeatId: 0, objectInstanceIds: [200] },
    ],
    gameObjects: [object(200, 28)],
    diffDeletedInstanceIds: [113],
    persistentAnnotations: [commanderRow(1, 200, 4)],
  })
  const returned = applyGsm(onBattlefield, {
    gameStateId: 3,
    zones: [
      { zoneId: 26, type: ZoneType.Command, ownerSeatId: 0, objectInstanceIds: [300] },
      { zoneId: 28, type: ZoneType.Battlefield, ownerSeatId: 0, objectInstanceIds: [] },
    ],
    gameObjects: [object(300, 26)],
    diffDeletedInstanceIds: [200],
    persistentAnnotations: [commanderRow(1, 300, 4)],
  })
  const meta = new Map([[901, { grpId: 901, name: 'Kenrith, the Returned King' }]])
  const opponentCommanders = (state: typeof initial) =>
    buildBoardProjection({ ...state, viewerSeatId: 1 }, meta, false).opponentCommandZone.map(
      (card) => [card.instanceId, card.commanderTax],
    )

  expect(opponentCommanders(initial)).toEqual([[113, 2]])
  expect(opponentCommanders(onBattlefield)).toEqual([])
  expect(
    buildBoardProjection({ ...onBattlefield, viewerSeatId: 1 }, meta, false).opponentBattlefield,
  ).toMatchObject([{ instanceId: 200, commander: true }])
  // The board keeps one geometry while the commander is away from the command zone.
  expect(
    buildBoardProjection({ ...onBattlefield, viewerSeatId: 1 }, meta, false).commanderGame,
  ).toBe(true)
  expect(opponentCommanders(returned)).toEqual([[300, 4]])
})

test('a library card shown to the viewer is inspectable; hidden cards and abilities are not', () => {
  const state = applyGsm(EMPTY_GAME_STATE, {
    type: GameStateType.Full,
    gameStateId: 1,
    players: [{ systemSeatNumber: 1 }, { systemSeatNumber: 2 }],
    zones: [
      { zoneId: 32, type: ZoneType.Library, ownerSeatId: 1, objectInstanceIds: [201, 202] },
      { zoneId: 36, type: ZoneType.Library, ownerSeatId: 2, objectInstanceIds: [301] },
      { zoneId: 27, type: ZoneType.Stack, objectInstanceIds: [401] },
    ],
    gameObjects: [
      {
        instanceId: 201,
        grpId: 601,
        type: GameObjectType.Card,
        zoneId: 32,
        ownerSeatId: 1,
        visibility: 2,
        viewers: [1],
      },
      { instanceId: 202, grpId: 602, type: GameObjectType.Card, zoneId: 32, ownerSeatId: 1 },
      {
        instanceId: 301,
        grpId: 603,
        type: GameObjectType.Card,
        zoneId: 36,
        ownerSeatId: 2,
        visibility: 2,
        viewers: [2],
      },
      { instanceId: 401, grpId: 604, type: GameObjectType.Ability, zoneId: 27, visibility: 1 },
    ],
  })
  const meta = new Map([[601, { grpId: 601, name: 'Grizzly Bears' }]])

  expect(
    buildBoardProjection(state, meta, false).inspectableCards.map(({ instanceId, name }) => ({
      instanceId,
      name,
    })),
  ).toEqual([{ instanceId: 201, name: 'Grizzly Bears' }])
})

test('inspectable cards keep one order whatever order the core sent the objects in, and skip objects no zone lists', () => {
  const card = (instanceId: number) => ({
    instanceId,
    grpId: instanceId,
    type: GameObjectType.Card,
    zoneId: 32,
    ownerSeatId: 1,
    visibility: Visibility.Public,
  })
  const ids = (order: number[]) =>
    buildBoardProjection(
      applyGsm(EMPTY_GAME_STATE, {
        type: GameStateType.Full,
        gameStateId: 1,
        players: [{ systemSeatNumber: 1 }, { systemSeatNumber: 2 }],
        zones: [{ zoneId: 32, type: ZoneType.Library, ownerSeatId: 1, objectInstanceIds: order }],
        gameObjects: [...order, 204].map(card),
      }),
      new Map(),
      false,
    ).inspectableCards.map(({ instanceId }) => instanceId)

  expect(ids([203, 201, 202])).toEqual([201, 202, 203])
  expect(ids([202, 203, 201])).toEqual([201, 202, 203])
})

test('marked damage follows the object and clears when the core clears it', () => {
  const tusker: GameObjectInfo = {
    instanceId: 501,
    grpId: 701,
    type: GameObjectType.Card,
    zoneId: 28,
    ownerSeatId: 2,
    controllerSeatId: 2,
    visibility: 1,
    power: { value: 3 },
    toughness: { value: 3 },
  }
  const shocked = applyGsm(EMPTY_GAME_STATE, {
    type: GameStateType.Full,
    gameStateId: 1,
    players: [{ systemSeatNumber: 1 }, { systemSeatNumber: 2 }],
    zones: [{ zoneId: 28, type: ZoneType.Battlefield, objectInstanceIds: [501] }],
    gameObjects: [{ ...tusker, damage: 2 }],
  })
  const cleared = applyGsm(shocked, { gameStateId: 2, gameObjects: [tusker] })

  expect(buildBoardProjection(shocked, new Map(), false).opponentBattlefield[0]).toMatchObject({
    powerToughness: '3/3',
    damage: 2,
  })
  expect(buildBoardProjection(cleared, new Map(), false).opponentBattlefield[0]?.damage).toBe(
    undefined,
  )
})

test("a player's speed and companion reach their plate", () => {
  const state = applyGsm(EMPTY_GAME_STATE, {
    type: GameStateType.Full,
    gameStateId: 1,
    players: [{ systemSeatNumber: 1 }, { systemSeatNumber: 2 }],
    persistentAnnotations: [
      {
        id: 1,
        type: [AnnotationType.Designation],
        affectorId: 1,
        affectedIds: [1],
        details: [
          { key: 'DesignationType', valueInt32: [21] },
          { key: 'value', valueInt32: [3] },
        ],
      },
      {
        id: 2,
        type: [AnnotationType.Designation],
        affectorId: 2,
        affectedIds: [2],
        details: [{ key: 'DesignationType', valueInt32: [7] }],
      },
    ],
  })
  const board = buildBoardProjection(state, new Map(), false)
  expect(board.viewer.markers).toMatchObject([{ name: 'Speed', value: 3 }])
  expect(board.opponent?.markers).toMatchObject([{ name: 'Companion' }])
})

test('a pod retains eliminated seats, associates controlled cards, and filters each opposing hand for the viewer', () => {
  const seats = [1, 2, 3, 4]
  const state = applyGsm(EMPTY_GAME_STATE, {
    gameStateId: 1,
    type: GameStateType.Full,
    persistentAnnotations: seats.flatMap((seat) =>
      [seat, 300 + seat].map((id) => ({
        id: 1000 + id,
        type: [AnnotationType.Designation],
        affectorId: id,
        affectedIds: [id],
        details: [
          { key: 'DesignationType', valueInt32: [1] },
          { key: 'grpid', valueInt32: [700 + seat] },
        ],
      })),
    ),
    players: seats.map((seat) => ({
      systemSeatNumber: seat,
      lifeTotal: 40 - seat,
      status: seat === 2 ? 2 : 1,
    })),
    zones: [
      {
        zoneId: 28,
        type: ZoneType.Battlefield,
        ownerSeatId: 0,
        objectInstanceIds: [101, 102, 103, 104],
      },
      {
        zoneId: 26,
        type: ZoneType.Command,
        ownerSeatId: 0,
        objectInstanceIds: seats.map((s) => 300 + s),
      },
      ...seats.map((seat) => ({
        zoneId: 31 + (seat - 1) * 4,
        type: ZoneType.Hand,
        ownerSeatId: seat,
        objectInstanceIds: [200 + seat],
      })),
    ],
    gameObjects: seats.flatMap((seat) => [
      {
        instanceId: 100 + seat,
        grpId: 500 + seat,
        type: GameObjectType.Card,
        zoneId: 28,
        ownerSeatId: 1,
        controllerSeatId: seat,
        visibility: Visibility.Public,
      },
      {
        instanceId: 300 + seat,
        grpId: 700 + seat,
        type: GameObjectType.Card,
        zoneId: 26,
        ownerSeatId: seat,
        controllerSeatId: seat,
        visibility: Visibility.Public,
      },
      {
        instanceId: 200 + seat,
        grpId: 600 + seat,
        type: GameObjectType.Card,
        zoneId: 31 + (seat - 1) * 4,
        ownerSeatId: seat,
        controllerSeatId: seat,
        visibility: Visibility.Private,
        viewers: seat === 3 ? [1, 3] : [seat],
      },
    ]),
  })
  const meta = new Map([[703, { grpId: 703, name: 'Commander Three' }]])
  const fields = buildBoardProjection(state, meta, false).seatBoards!
  expect(fields[2]?.commanderNames).toEqual(['Commander Three'])
  expect(fields.map((field) => field.commanders.map((card) => card.instanceId))).toEqual([
    [301],
    [302],
    [303],
    [304],
  ])
  expect(fields.map((s) => s.player.seatId)).toEqual(seats)
  expect(fields.map((s) => s.battlefield.map((c) => c.instanceId))).toEqual([
    [101],
    [102],
    [103],
    [104],
  ])
  expect(fields.map((s) => s.hand.map((c) => c.instanceId))).toEqual([[201], [], [203], []])
  expect(fields.filter((s) => s.player.eliminated).map((s) => s.player.seatId)).toEqual([2])

  const afterCast = applyGsm(state, {
    gameStateId: 2,
    zones: [
      { zoneId: 26, type: ZoneType.Command, ownerSeatId: 0, objectInstanceIds: [301, 302, 304] },
      {
        zoneId: 28,
        type: ZoneType.Battlefield,
        ownerSeatId: 0,
        objectInstanceIds: [101, 102, 103, 104, 403],
      },
    ],
    diffDeletedInstanceIds: [303],
    diffDeletedPersistentAnnotationIds: [1303],
    gameObjects: [
      {
        instanceId: 403,
        grpId: 703,
        type: GameObjectType.Card,
        ownerSeatId: 3,
        controllerSeatId: 3,
        zoneId: 28,
        visibility: Visibility.Public,
      },
    ],
  })
  const third = buildBoardProjection(afterCast, meta, false).seatBoards!.find(
    (field) => field.player.seatId === 3,
  )!
  expect(third.commanders).toEqual([])
  expect(third.commanderNames).toEqual(['Commander Three'])
  expect(third.battlefield.map((card) => card.instanceId)).toContain(403)
})

test('a solo game can finish for the viewer without declaring one of the remaining seats the winner', () => {
  const terminal = applyGsm(EMPTY_GAME_STATE, {
    gameStateId: 2,
    type: GameStateType.Full,
    players: [1, 2, 3, 4].map((n) => ({
      systemSeatNumber: n,
      teamId: n,
      status: n === 1 ? PlayerStatus.PendingLoss : PlayerStatus.InGame,
    })),
    gameInfo: {
      stage: GameStage.GameOver,
      results: [{ result: ResultType.WinLoss, winningTeamId: 0 }],
    },
  })
  expect(terminal.outcome).toMatchObject({ viewerResult: 'loss', winningTeamId: 0 })
})

test('only an active companion offer lets the player move the sideboard card to hand', () => {
  const state = applyGsm(EMPTY_GAME_STATE, {
    type: GameStateType.Full,
    gameStateId: 1,
    players: [{ systemSeatNumber: 1 }, { systemSeatNumber: 2 }],
    persistentAnnotations: [1, 101, 102, 103].map((id) => ({
      id,
      type: [AnnotationType.Designation],
      affectedIds: [id],
      details: [{ key: 'DesignationType', valueInt32: [7] }],
    })),
    zones: [
      { zoneId: 80, type: ZoneType.Sideboard, ownerSeatId: 1, objectInstanceIds: [100, 102, 101] },
      { zoneId: 81, type: ZoneType.Sideboard, ownerSeatId: 2, objectInstanceIds: [103] },
    ],
    gameObjects: [
      {
        instanceId: 100,
        grpId: 901,
        zoneId: 80,
        visibility: Visibility.Public,
      },
      { instanceId: 102, grpId: 902, zoneId: 80, visibility: Visibility.Private },
      { instanceId: 103, grpId: 903, zoneId: 81, visibility: Visibility.Public },
      {
        instanceId: 101,
        grpId: 900,
        type: GameObjectType.Card,
        ownerSeatId: 1,
        controllerSeatId: 1,
        zoneId: 80,
        visibility: Visibility.Public,
      },
    ],
  })
  const cards = new Map([[900, { grpId: 900, name: 'Lurrus' }]])
  expect(buildBoardProjection(state, cards, false).companion?.instanceId).toBe(101)
  const moved = applyGsm(state, {
    gameStateId: 2,
    zones: [
      { zoneId: 80, type: ZoneType.Sideboard, ownerSeatId: 1, objectInstanceIds: [100, 102] },
    ],
  })
  expect(buildBoardProjection(moved, cards, false).companion).toBeUndefined()
  const offer = {
    actionType: ActionType.Special,
    instanceId: 101,
    facetId: 101,
    grpId: 900,
    abilityGrpId: 202,
    manaCost: [{ color: [ManaColor.Generic], count: 3 }],
  }
  const project = (actions: (typeof offer)[]) =>
    buildBoardProjection(
      applyActions(state, {
        msgId: 2,
        actionsAvailableReq: { actions, inactiveActions: actions.length ? [] : [offer] },
      }),
      cards,
      false,
    )
  expect(project([offer]).nonHandActionCards).toMatchObject([
    {
      card: { name: 'Lurrus' },
      action: { label: 'Put Lurrus into hand', facetId: 101, abilityGrpId: 202, manaCost: '{3}' },
    },
  ])
  expect(project([]).companion?.name).toBe('Lurrus')
  expect(project([]).nonHandActionCards).toEqual([])
  expect(project([{ ...offer, abilityGrpId: 203 }]).nonHandActionCards).toEqual([])
})

test('the opening hand names each public companion without exposing sideboard cards', () => {
  const state = applyGsm(EMPTY_GAME_STATE, {
    type: GameStateType.Full,
    gameStateId: 1,
    players: [{ systemSeatNumber: 1 }, { systemSeatNumber: 2 }],
    zones: [
      { zoneId: 30, type: ZoneType.Sideboard, ownerSeatId: 1, objectInstanceIds: [100, 101] },
      { zoneId: 34, type: ZoneType.Sideboard, ownerSeatId: 2, objectInstanceIds: [102] },
    ],
    gameObjects: [100, 101, 102].map((instanceId) => ({
      instanceId,
      grpId: instanceId,
      type: GameObjectType.Card,
      zoneId: instanceId === 102 ? 34 : 30,
      visibility: instanceId === 100 ? Visibility.Private : Visibility.Public,
    })),
  })
  const meta = new Map(
    [100, 101, 102].map((grpId) => [
      grpId,
      { grpId, name: ['Private', 'Lurrus', 'Obosh'][grpId - 100]! },
    ]),
  )
  const board = buildBoardProjection(state, meta, false)
  expect(board.viewer.openingCompanion).toBe('Lurrus')
  expect(board.opponent?.openingCompanion).toBe('Obosh')
  expect(board.nonHandActionCards).toEqual([])
})
