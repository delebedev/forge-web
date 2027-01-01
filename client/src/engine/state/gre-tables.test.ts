import { expect, test } from 'bun:test'
import type { GreTables } from './gre-tables'
import { deriveLegalActions } from './gre-legal-actions'
import {
  applyGsmToTables,
  objectGrpId,
  objectLabel,
  objectZoneType,
  requestSource,
} from './gre-tables'
import { type CardMeta } from './gre-view-types'
import { cardsInZone, playerViews, stackEntryCount } from './gre-zone-queries'
import {
  ActionType,
  GameObjectType,
  ZoneType,
  AnnotationType,
  type Action,
  type GameObjectInfo,
} from '../generated/gre'

function emptyTables(): GreTables {
  return { objects: new Map(), zones: new Map(), players: new Map() }
}

test('current face-down types replace printed land and enchantment characteristics', () => {
  const tables = applyGsmToTables(emptyTables(), {
    zones: [{ zoneId: 28, type: ZoneType.Battlefield, objectInstanceIds: [100, 101] }],
    gameObjects: [
      {
        instanceId: 100,
        grpId: 10,
        zoneId: 28,
        ownerSeatId: 1,
        cardTypes: [2],
        isFacedown: true,
        power: { value: 2 },
        toughness: { value: 2 },
      },
      {
        instanceId: 101,
        grpId: 11,
        zoneId: 28,
        ownerSeatId: 1,
        cardTypes: [2],
        isFacedown: true,
        power: { value: 2 },
        toughness: { value: 2 },
      },
    ],
  })
  const meta = new Map<number, CardMeta>([
    [10, { grpId: 10, name: 'Forest', types: 'Basic Land', subtypes: 'Forest' }],
    [11, { grpId: 11, name: 'Lumithread Field', types: 'Enchantment' }],
  ])
  const cards = cardsInZone(tables, ZoneType.Battlefield, 1, [], meta)
  expect(cards.map((card) => card.typeLine)).toEqual(['Creature', 'Creature'])
  expect(cards.map((card) => card.powerToughness)).toEqual(['2/2', '2/2'])
})

test('a face-down noncreature uses public land types without printed creature stats', () => {
  const tables = applyGsmToTables(emptyTables(), {
    zones: [{ zoneId: 28, type: ZoneType.Battlefield, objectInstanceIds: [100] }],
    gameObjects: [
      {
        instanceId: 100,
        grpId: 10,
        zoneId: 28,
        ownerSeatId: 1,
        cardTypes: [5],
        subtypes: [29],
        isFacedown: true,
      },
    ],
  })
  const meta = new Map<number, CardMeta>([
    [
      10,
      {
        grpId: 10,
        name: 'Grizzly Bears',
        types: 'Creature',
        subtypes: 'Bear',
        power: '2',
        toughness: '2',
      },
    ],
  ])
  const card = cardsInZone(tables, ZoneType.Battlefield, 1, [], meta)[0]!
  expect(card.typeLine).toBe('Land — Forest')
  expect(card.powerToughness).toBe('')
})

test('a face-down card carries its printed face only for the viewer it is private to', () => {
  const tables = applyGsmToTables(emptyTables(), {
    zones: [{ zoneId: 28, type: ZoneType.Battlefield, objectInstanceIds: [100, 101] }],
    gameObjects: [
      {
        instanceId: 100,
        grpId: 10,
        zoneId: 28,
        ownerSeatId: 1,
        controllerSeatId: 1,
        cardTypes: [2],
        isFacedown: true,
        visibility: 2,
        viewers: [1],
        power: { value: 2 },
        toughness: { value: 2 },
      },
      {
        instanceId: 101,
        grpId: 3,
        zoneId: 28,
        ownerSeatId: 2,
        controllerSeatId: 2,
        cardTypes: [2],
        isFacedown: true,
        visibility: 1,
        power: { value: 2 },
        toughness: { value: 2 },
      },
    ],
  })
  const meta = new Map<number, CardMeta>([
    [
      10,
      {
        grpId: 10,
        name: 'Lumithread Field',
        types: 'Enchantment',
        rulesText: 'Creatures you control get +0/+1.',
        keywords: [],
      },
    ],
  ])

  const [own] = cardsInZone(tables, ZoneType.Battlefield, 1, [], meta, 1)
  const [opponent] = cardsInZone(tables, ZoneType.Battlefield, 2, [], meta, 1)
  expect(own).toMatchObject({ faceDown: true, typeLine: 'Creature', powerToughness: '2/2' })
  expect(own?.hiddenFace).toMatchObject({
    name: 'Lumithread Field',
    faceDown: false,
    typeLine: 'Enchantment',
    powerToughness: '',
    rulesText: 'Creatures you control get +0/+1.',
  })
  expect(own?.hiddenFaceSoleViewer).toBe(true)
  expect(opponent?.faceDown).toBe(true)
  expect(opponent?.hiddenFace).toBeUndefined()
})

test('a face-down card private to another seat, or without metadata, has no hidden face', () => {
  const faceDown = (instanceId: number, viewers: number[]): GameObjectInfo => ({
    instanceId,
    grpId: 10,
    zoneId: 28,
    ownerSeatId: 2,
    controllerSeatId: 2,
    cardTypes: [2],
    isFacedown: true,
    visibility: 2,
    viewers,
  })
  const tables = applyGsmToTables(emptyTables(), {
    zones: [{ zoneId: 28, type: ZoneType.Battlefield, objectInstanceIds: [100, 101] }],
    gameObjects: [faceDown(100, [2]), faceDown(101, [1, 2])],
  })
  const meta = new Map<number, CardMeta>([[10, { grpId: 10, name: 'Lumithread Field' }]])

  const [otherSeat, shared] = cardsInZone(tables, ZoneType.Battlefield, 2, [], meta, 1)
  expect(otherSeat?.hiddenFace).toBeUndefined()
  expect(shared?.hiddenFace?.name).toBe('Lumithread Field')
  expect(shared?.hiddenFaceSoleViewer).toBe(false)
  const loading = cardsInZone(tables, ZoneType.Battlefield, 2, [], new Map(), 2)
  expect(loading.map((card) => card.hiddenFace)).toEqual([undefined, undefined])
})

test('face-up refresh restores current types and older metadata-only objects remain readable', () => {
  let tables = applyGsmToTables(emptyTables(), {
    zones: [{ zoneId: 28, type: ZoneType.Battlefield, objectInstanceIds: [100, 101] }],
    gameObjects: [
      {
        instanceId: 100,
        grpId: 10,
        zoneId: 28,
        ownerSeatId: 1,
        cardTypes: [2],
        isFacedown: true,
        power: { value: 2 },
        toughness: { value: 2 },
      },
      { instanceId: 101, grpId: 11, zoneId: 28, ownerSeatId: 1 },
    ],
  })
  const meta = new Map<number, CardMeta>([
    [10, { grpId: 10, name: 'Lumithread Field', types: 'Enchantment' }],
    [11, { grpId: 11, name: 'Forest', types: 'Basic Land', subtypes: 'Forest' }],
  ])
  tables = applyGsmToTables(tables, {
    gameObjects: [{ instanceId: 100, grpId: 10, zoneId: 28, ownerSeatId: 1, cardTypes: [3] }],
  })
  const cards = cardsInZone(tables, ZoneType.Battlefield, 1, [], meta)
  expect(cards[0]).toMatchObject({ typeLine: 'Enchantment', faceDown: false, powerToughness: '' })
  expect(cards[1]?.typeLine).toBe('Basic Land — Forest')
})

test('Full GSM builds opening hand selectors', () => {
  const tables = applyGsmToTables(emptyTables(), {
    zones: [
      {
        zoneId: 10,
        type: ZoneType.Hand,
        ownerSeatId: 1,
        objectInstanceIds: [100, 101, 102, 103, 104, 105, 106],
      },
      { zoneId: 20, type: ZoneType.Battlefield, objectInstanceIds: [] },
    ],
    gameObjects: [100, 101, 102, 103, 104, 105, 106].map((instanceId) => ({
      instanceId,
      grpId: 75556,
      zoneId: 10,
      ownerSeatId: 1,
      controllerSeatId: 1,
    })),
  })

  const actions: Action[] = [{ actionType: ActionType.Play, instanceId: 100 }]
  const hand = cardsInZone(
    tables,
    ZoneType.Hand,
    1,
    actions,
    new Map([
      [
        75556,
        {
          grpId: 75556,
          name: 'Plains',
          setCode: 'M21',
          rarity: 'BasicLand',
          imageUrl: 'https://cards.scryfall.io/normal/front/test.jpg',
        },
      ],
    ]),
  )

  expect(hand).toHaveLength(7)
  expect(hand[0]?.name).toBe('Plains')
  expect(hand[0]?.artwork?.imageUrl).toBe('https://cards.scryfall.io/normal/front/test.jpg')
  expect(hand[0]?.playableLand).toBe(true)
  expect(hand[0]).toMatchObject({ setCode: 'M21', rarity: 'BasicLand' })
})

test('Diff moves a land from hand to shared battlefield', () => {
  let tables = applyGsmToTables(emptyTables(), {
    zones: [
      { zoneId: 10, type: ZoneType.Hand, ownerSeatId: 1, objectInstanceIds: [100, 101] },
      { zoneId: 20, type: ZoneType.Battlefield, objectInstanceIds: [] },
    ],
    gameObjects: [
      { instanceId: 100, grpId: 75556, zoneId: 10, ownerSeatId: 1, controllerSeatId: 1 },
      { instanceId: 101, grpId: 75446, zoneId: 10, ownerSeatId: 1, controllerSeatId: 1 },
    ],
  })

  tables = applyGsmToTables(tables, {
    zones: [
      { zoneId: 10, type: ZoneType.Hand, ownerSeatId: 1, objectInstanceIds: [101] },
      { zoneId: 20, type: ZoneType.Battlefield, objectInstanceIds: [100] },
    ],
    gameObjects: [
      { instanceId: 100, grpId: 75556, zoneId: 20, ownerSeatId: 1, controllerSeatId: 1 },
    ],
  })

  expect(cardsInZone(tables, ZoneType.Hand, 1, [], new Map())).toHaveLength(1)
  expect(cardsInZone(tables, ZoneType.Battlefield, 1, [], new Map())).toHaveLength(1)
})

test('Battlefield selectors split viewer and opponent permanents in shared zone', () => {
  const tables = applyGsmToTables(emptyTables(), {
    zones: [
      { zoneId: 20, type: ZoneType.Battlefield, ownerSeatId: 0, objectInstanceIds: [100, 200] },
    ],
    gameObjects: [
      { instanceId: 100, grpId: 75556, zoneId: 20, ownerSeatId: 1, controllerSeatId: 1 },
      { instanceId: 200, grpId: 75556, zoneId: 20, ownerSeatId: 2, controllerSeatId: 2 },
    ],
  })

  expect(
    cardsInZone(tables, ZoneType.Battlefield, 1, [], new Map()).map((card) => card.instanceId),
  ).toEqual([100])
  expect(
    cardsInZone(tables, ZoneType.Battlefield, 2, [], new Map()).map((card) => card.instanceId),
  ).toEqual([200])
})

test('battlefield views keep token kind and copy flag so same-named objects stay distinguishable', () => {
  const tables = applyGsmToTables(emptyTables(), {
    zones: [{ zoneId: 28, type: ZoneType.Battlefield, objectInstanceIds: [450, 451, 452] }],
    gameObjects: [
      { instanceId: 450, type: 1, grpId: 910, zoneId: 28, ownerSeatId: 1, controllerSeatId: 1 },
      {
        instanceId: 451,
        type: 2,
        isCopy: true,
        grpId: 910,
        zoneId: 28,
        ownerSeatId: 1,
        controllerSeatId: 1,
      },
      { instanceId: 452, type: 2, grpId: 911, zoneId: 28, ownerSeatId: 1, controllerSeatId: 1 },
    ],
  })
  const [original, copy, token] = cardsInZone(tables, ZoneType.Battlefield, 1, [], new Map())
  expect(original?.copy).toBeUndefined()
  expect(copy).toMatchObject({ objectType: 2, copy: true })
  expect(token?.objectType).toBe(2)
  expect(token?.copy).toBeUndefined()
})

test('Player views expose life, priority, active player, and zone counts', () => {
  const tables = applyGsmToTables(emptyTables(), {
    players: [
      { systemSeatNumber: 1, lifeTotal: 17, startingLifeTotal: 20 },
      { systemSeatNumber: 2, lifeTotal: 9, startingLifeTotal: 20 },
    ],
    zones: [
      { zoneId: 10, type: ZoneType.Hand, ownerSeatId: 1, objectInstanceIds: [100, 101] },
      { zoneId: 11, type: ZoneType.Library, ownerSeatId: 1, objectInstanceIds: [102, 103, 104] },
      { zoneId: 12, type: ZoneType.Graveyard, ownerSeatId: 1, objectInstanceIds: [105] },
      { zoneId: 13, type: ZoneType.Hand, ownerSeatId: 2, objectInstanceIds: [200] },
    ],
  })

  const players = playerViews(
    tables,
    1,
    {
      phase: '4',
      step: '0',
      next: '-',
      turnNumber: 3,
      activeSeatId: 2,
      prioritySeatId: 1,
      decisionSeatId: 1,
    },
    new Map(),
    [],
  )
  expect(players.find((player) => player.seatId === 1)).toMatchObject({
    lifeTotal: 17,
    handCount: 2,
    libraryCount: 3,
    graveyardCount: 1,
    isViewer: true,
    hasPriority: true,
  })
  expect(players.find((player) => player.seatId === 2)).toMatchObject({
    lifeTotal: 9,
    handCount: 1,
    isActive: true,
  })
})

test('RevealedCardDeleted annotations remove stale revealed proxies', () => {
  let tables = applyGsmToTables(emptyTables(), {
    zones: [{ zoneId: 35, type: ZoneType.Hand, ownerSeatId: 2, objectInstanceIds: [117, 118] }],
    gameObjects: [
      { instanceId: 117, grpId: 93018, zoneId: 35, ownerSeatId: 2, controllerSeatId: 2 },
      { instanceId: 118, grpId: 79334, zoneId: 35, ownerSeatId: 2, controllerSeatId: 2 },
      { instanceId: 135, grpId: 93018, zoneId: 35, ownerSeatId: 2, controllerSeatId: 2 },
      { instanceId: 136, grpId: 79334, zoneId: 35, ownerSeatId: 2, controllerSeatId: 2 },
    ],
  })

  tables = applyGsmToTables(tables, {
    zones: [{ zoneId: 35, type: ZoneType.Hand, ownerSeatId: 2, objectInstanceIds: [118] }],
    gameObjects: [
      { instanceId: 117, grpId: 93018, zoneId: 30, ownerSeatId: 2, controllerSeatId: 2 },
      { instanceId: 138, grpId: 93018, zoneId: 37, ownerSeatId: 2, controllerSeatId: 2 },
    ],
    annotations: [
      { type: [60], affectedIds: [135] },
      { type: [AnnotationType.RevealedCardDeleted], affectedIds: [136] },
    ],
  })

  const hand = cardsInZone(
    tables,
    ZoneType.Hand,
    2,
    [],
    new Map([
      [93018, { grpId: 93018, name: 'Murder' }],
      [79334, { grpId: 79334, name: 'Grizzly Bears' }],
    ]),
  )
  expect(hand.map((card) => card.name)).toEqual(['Grizzly Bears'])
})

test('Object label helpers use metadata and stable fallbacks', () => {
  const tables = applyGsmToTables(emptyTables(), {
    zones: [{ zoneId: 10, type: ZoneType.Hand, ownerSeatId: 1, objectInstanceIds: [101] }],
    gameObjects: [{ instanceId: 101, grpId: 123, zoneId: 10, ownerSeatId: 1, controllerSeatId: 1 }],
  })
  const meta = new Map([[123, { grpId: 123, name: 'Giant Growth' }]])

  expect(objectGrpId(101, tables)).toBe(123)
  expect(objectZoneType(101, tables)).toBe(ZoneType.Hand)
  expect(objectLabel(101, tables, meta)).toBe('Giant Growth')
  expect(objectLabel(999, tables, meta, 'Player seat 999')).toBe('Player seat 999')
})

const renamedAngel: GameObjectInfo = {
  instanceId: 101,
  grpId: 10,
  name: 20,
  type: GameObjectType.Card,
  zoneId: 28,
  ownerSeatId: 1,
  controllerSeatId: 1,
}

function battlefieldWith(...gameObjects: GameObjectInfo[]): GreTables {
  return applyGsmToTables(emptyTables(), {
    zones: [
      {
        zoneId: 28,
        type: ZoneType.Battlefield,
        objectInstanceIds: gameObjects.map((object) => object.instanceId ?? 0),
      },
    ],
    gameObjects,
  })
}

const angel: CardMeta = {
  grpId: 10,
  titleId: 10,
  name: 'Serra Angel',
  rulesText: 'Flying, vigilance',
  imageUrl: '/angel.webp',
}
const bears: CardMeta = { grpId: 20, titleId: 20, name: 'Grizzly Bears', rulesText: '' }

test('a renamed permanent shows its new name and keeps its own rules and artwork', () => {
  const tables = battlefieldWith(renamedAngel)
  const names = (tablesNow: GreTables, meta: Map<number, CardMeta>) => [
    objectLabel(101, tablesNow, meta),
    cardsInZone(tablesNow, ZoneType.Battlefield, 1, [], meta)[0]?.name,
    requestSource(101, tablesNow, meta).source?.name,
  ]
  const all = (name: string) => [name, name, name]
  const printed = new Map([[10, angel]])
  // The new name waits for its own card's metadata.
  expect(names(tables, printed)).toEqual(all('Serra Angel'))
  const loaded = new Map([...printed, [20, bears] as const])
  expect(names(tables, loaded)).toEqual(all('Grizzly Bears'))
  expect(cardsInZone(tables, ZoneType.Battlefield, 1, [], loaded)[0]).toMatchObject({
    grpId: 10,
    rulesText: 'Flying, vigilance',
    artwork: { imageUrl: '/angel.webp' },
  })
  // The effect ends: the object sends its own title again.
  const restored = applyGsmToTables(tables, { gameObjects: [{ ...renamedAngel, name: 10 }] })
  expect(names(restored, loaded)).toEqual(all('Serra Angel'))
})

test("a renamed permanent's ability is named by the new name", () => {
  const tables = applyGsmToTables(battlefieldWith(renamedAngel), {
    zones: [{ zoneId: 27, type: ZoneType.Stack, objectInstanceIds: [102] }],
    gameObjects: [
      {
        instanceId: 102,
        grpId: 900,
        type: GameObjectType.Ability,
        parentId: 101,
        zoneId: 27,
        controllerSeatId: 1,
      },
    ],
  })
  const meta = new Map([
    [10, angel],
    [20, bears],
  ])
  expect(requestSource(102, tables, meta).source).toEqual({
    instanceId: 101,
    name: 'Grizzly Bears',
  })
  expect(cardsInZone(tables, ZoneType.Stack, 1, [], meta)[0]).toMatchObject({
    name: 'Grizzly Bears',
    sourceCard: { name: 'Grizzly Bears' },
  })
})

test("a renamed permanent's own actions use its new name, another face its own", () => {
  const tables = battlefieldWith(renamedAngel)
  const meta = new Map<number, CardMeta>([
    [10, angel],
    [20, bears],
    [11, { grpId: 11, titleId: 11, name: 'Other Face' }],
  ])
  const names = [10, 11].map(
    (grpId) =>
      deriveLegalActions([{ actionType: ActionType.Cast, instanceId: 101, grpId }], tables, meta)[0]
        ?.cardName,
  )
  expect(names).toEqual(['Grizzly Bears', 'Other Face'])
})

test('a title that is no rename leaves the printed name', () => {
  const room: CardMeta = {
    grpId: 30,
    titleId: 30,
    name: 'Kitchen and Cellar',
    types: 'Enchantment',
    subtypes: 'Room',
    linkedFaceGrpIds: [31, 32],
  }
  const meta = new Map<number, CardMeta>([
    [10, angel],
    [20, bears],
    [30, room],
    [31, { grpId: 31, titleId: 31, name: 'Kitchen' }],
    [32, { grpId: 32, titleId: 32, name: 'Cellar' }],
    [33, { grpId: 33, titleId: 33, name: 'SP//dr, Piloted by Peni', linkedFaceGrpIds: [] }],
    // Metadata saved before the page kept title IDs.
    [40, { grpId: 40, name: 'Old Save' }],
  ])
  const cases: Array<[Partial<GameObjectInfo>, string]> = [
    [{ name: 10 }, 'Serra Angel'],
    [{ name: 0 }, 'Serra Angel'],
    [{ name: undefined }, 'Serra Angel'],
    // A Room is titled by its open door.
    [{ grpId: 30, name: 31 }, 'Kitchen and Cellar'],
    [{ grpId: 33, name: 20 }, 'Grizzly Bears'],
    [{ grpId: 40 }, 'Old Save'],
    [{ grpId: 3, isFacedown: true }, 'Card'],
    [{ grpId: 10, isFacedown: true }, 'Serra Angel'],
  ]
  for (const [object, name] of cases) {
    const tables = battlefieldWith({ ...renamedAngel, ...object })
    expect(objectLabel(101, tables, meta)).toBe(name)
    expect(cardsInZone(tables, ZoneType.Battlefield, 1, [], meta)[0]?.name).toBe(name)
  }
  // A copy sends the title of the card it copies.
  const copy = { ...battlefieldWith(renamedAngel), copyDefinitions: new Map([[101, 20]]) }
  expect(objectLabel(101, copy, meta)).toBe('Grizzly Bears')
  expect(cardsInZone(copy, ZoneType.Battlefield, 1, [], meta)[0]?.name).toBe('Grizzly Bears')
})

test('Card selectors expose activations in hand and battlefield', () => {
  const tables = applyGsmToTables(emptyTables(), {
    zones: [
      { zoneId: 10, type: ZoneType.Hand, ownerSeatId: 1, objectInstanceIds: [101] },
      { zoneId: 20, type: ZoneType.Battlefield, ownerSeatId: 0, objectInstanceIds: [102] },
    ],
    gameObjects: [
      { instanceId: 101, grpId: 111, zoneId: 10, ownerSeatId: 1, controllerSeatId: 1 },
      { instanceId: 102, grpId: 222, zoneId: 20, ownerSeatId: 1, controllerSeatId: 1 },
    ],
  })
  const actions: Action[] = [
    { actionType: ActionType.Activate, instanceId: 101 },
    { actionType: ActionType.Activate, instanceId: 102 },
  ]

  expect(cardsInZone(tables, ZoneType.Hand, 1, actions, new Map())[0]?.playableActivation).toBe(
    true,
  )
  expect(
    cardsInZone(tables, ZoneType.Battlefield, 1, actions, new Map())[0]?.playableActivation,
  ).toBe(true)
})

test('Card selectors expose viewer cards in shared graveyard and exile zones', () => {
  const tables = applyGsmToTables(emptyTables(), {
    zones: [
      { zoneId: 30, type: ZoneType.Graveyard, ownerSeatId: 0, objectInstanceIds: [301, 302] },
      { zoneId: 31, type: ZoneType.Exile, ownerSeatId: 0, objectInstanceIds: [401, 402] },
    ],
    gameObjects: [
      { instanceId: 301, grpId: 1, zoneId: 30, ownerSeatId: 1, controllerSeatId: 1 },
      { instanceId: 302, grpId: 2, zoneId: 30, ownerSeatId: 2, controllerSeatId: 2 },
      { instanceId: 401, grpId: 3, zoneId: 31, ownerSeatId: 1, controllerSeatId: 1 },
      { instanceId: 402, grpId: 4, zoneId: 31, ownerSeatId: 2, controllerSeatId: 2 },
    ],
  })

  expect(
    cardsInZone(tables, ZoneType.Graveyard, 1, [], new Map()).map((card) => card.instanceId),
  ).toEqual([301])
  expect(
    cardsInZone(tables, ZoneType.Exile, 1, [], new Map()).map((card) => card.instanceId),
  ).toEqual([401])
  expect(
    cardsInZone(tables, ZoneType.Graveyard, 2, [], new Map()).map((card) => card.instanceId),
  ).toEqual([302])
  expect(
    cardsInZone(tables, ZoneType.Exile, 2, [], new Map()).map((card) => card.instanceId),
  ).toEqual([402])
})

test('Card selectors prefer dynamic power and toughness over card metadata', () => {
  const tables = applyGsmToTables(emptyTables(), {
    zones: [{ zoneId: 20, type: ZoneType.Battlefield, ownerSeatId: 0, objectInstanceIds: [500] }],
    gameObjects: [
      {
        instanceId: 500,
        grpId: 900,
        zoneId: 20,
        ownerSeatId: 1,
        controllerSeatId: 1,
        power: { value: 2 },
        toughness: { value: 3 },
      },
    ],
  })

  expect(
    cardsInZone(
      tables,
      ZoneType.Battlefield,
      1,
      [],
      new Map([[900, { grpId: 900, name: 'Monastery Swiftspear', power: '1', toughness: '2' }]]),
    )[0]?.powerToughness,
  ).toBe('2/3')
})

test.each([
  ['zero power', { power: {}, toughness: { value: 2 } }, undefined, '0/2'],
  ['zero toughness', { power: { value: 2 }, toughness: {} }, undefined, '2/0'],
  ['both zero', { power: {}, toughness: {} }, undefined, '0/0'],
  ['explicit zero', { power: { value: 0 }, toughness: { value: 0 } }, undefined, '0/0'],
  ['negative values', { power: { value: -1 }, toughness: { value: -2 } }, undefined, '-1/-2'],
  ['missing values', {}, undefined, ''],
  ['metadata fallback', {}, { grpId: 900, power: '3', toughness: '4' }, '3/4'],
  ['zero metadata fallback', {}, { grpId: 900, power: '0', toughness: '0' }, '0/0'],
  [
    'zero overrides metadata',
    { power: {}, toughness: {} },
    { grpId: 900, power: '3', toughness: '4' },
    '0/0',
  ],
  ['missing toughness stays missing', { power: {} }, { grpId: 900, toughness: '4' }, '0/'],
  ['missing power stays missing', { toughness: {} }, { grpId: 900, power: '3' }, '/0'],
] as const)('Card selectors preserve numeric wrapper presence: %s', (_, stats, meta, expected) => {
  const tables = applyGsmToTables(emptyTables(), {
    zones: [{ zoneId: 20, type: ZoneType.Battlefield, objectInstanceIds: [500] }],
    gameObjects: [{ instanceId: 500, grpId: 900, zoneId: 20, ownerSeatId: 1, ...stats }],
  })
  expect(
    cardsInZone(tables, ZoneType.Battlefield, 1, [], new Map(meta ? [[900, meta]] : []))[0]
      ?.powerToughness,
  ).toBe(expected)
})

test('stack abilities use source card metadata without changing ability identity', () => {
  const tables = applyGsmToTables(emptyTables(), {
    zones: [{ zoneId: 40, type: ZoneType.Stack, ownerSeatId: 0, objectInstanceIds: [301] }],
    gameObjects: [
      { instanceId: 100, grpId: 75446, zoneId: 20, ownerSeatId: 1, controllerSeatId: 1 },
      {
        instanceId: 301,
        grpId: 900001,
        parentId: 100,
        type: GameObjectType.Ability,
        zoneId: 40,
        ownerSeatId: 1,
        controllerSeatId: 1,
      },
    ],
  })
  const metadata = new Map([
    [75446, { grpId: 75446, name: 'Goblin', imageUrl: '/goblin.jpg', artist: 'Creator' }],
  ])
  expect(cardsInZone(tables, ZoneType.Stack, 0, [], metadata)[0]).toMatchObject({
    instanceId: 301,
    grpId: 900001,
    name: 'Goblin',
    artwork: { imageUrl: '/goblin.jpg', artist: 'Creator' },
    objectType: GameObjectType.Ability,
  })
})

test('unlisted stack abilities appear until deleted without admitting unlisted spells', () => {
  let tables = applyGsmToTables(emptyTables(), {
    zones: [{ zoneId: 40, type: ZoneType.Stack, ownerSeatId: 0, objectInstanceIds: [301] }],
    gameObjects: [
      { instanceId: 100, grpId: 75446, zoneId: 20, ownerSeatId: 1, controllerSeatId: 1 },
      { instanceId: 301, grpId: 75446, zoneId: 40, ownerSeatId: 1, controllerSeatId: 1 },
    ],
  })
  tables = applyGsmToTables(tables, {
    gameObjects: [
      {
        instanceId: 302,
        grpId: 900001,
        parentId: 100,
        type: GameObjectType.Ability,
        zoneId: 40,
        ownerSeatId: 1,
        controllerSeatId: 1,
      },
      { instanceId: 303, grpId: 75446, zoneId: 40, ownerSeatId: 1, controllerSeatId: 1 },
    ],
  })
  expect(
    cardsInZone(tables, ZoneType.Stack, 0, [], new Map()).map((card) => card.instanceId),
  ).toEqual([302, 301])
  expect(stackEntryCount(tables)).toBe(2)

  tables = applyGsmToTables(tables, { diffDeletedInstanceIds: [302] })
  expect(
    cardsInZone(tables, ZoneType.Stack, 0, [], new Map()).map((card) => card.instanceId),
  ).toEqual([301])
  expect(stackEntryCount(tables)).toBe(1)
})

test('fallback stack abilities preserve batch order and put later batches first', () => {
  const ability = (instanceId: number) => ({
    instanceId,
    grpId: 900001,
    type: GameObjectType.Ability,
    zoneId: 40,
    ownerSeatId: 1,
    controllerSeatId: 1,
  })
  let tables = applyGsmToTables(emptyTables(), {
    zones: [{ zoneId: 40, type: ZoneType.Stack, ownerSeatId: 0, objectInstanceIds: [301] }],
    gameObjects: [
      { instanceId: 301, grpId: 75446, zoneId: 40, ownerSeatId: 1, controllerSeatId: 1 },
    ],
  })
  const order = () =>
    cardsInZone(tables, ZoneType.Stack, 0, [], new Map()).map((card) => card.instanceId)
  tables = applyGsmToTables(tables, { gameObjects: [ability(900), ability(2)] })
  expect(order()).toEqual([900, 2, 301])
  tables = applyGsmToTables(tables, { gameObjects: [ability(1)] })
  expect(order()).toEqual([1, 900, 2, 301])
  tables = applyGsmToTables(tables, { gameObjects: [ability(2)] })
  expect(order()).toEqual([1, 900, 2, 301])
  tables = applyGsmToTables(tables, { diffDeletedInstanceIds: [1] })
  expect(order()).toEqual([900, 2, 301])
  tables = applyGsmToTables(tables, {
    zones: [{ zoneId: 40, type: ZoneType.Stack, ownerSeatId: 0, objectInstanceIds: [2, 900, 301] }],
  })
  expect(order()).toEqual([2, 900, 301])
  tables = applyGsmToTables(tables, {
    zones: [
      { zoneId: 40, type: ZoneType.Stack, ownerSeatId: 0, objectInstanceIds: [900, 301] },
      { zoneId: 50, type: 9, ownerSeatId: 0, objectInstanceIds: [2] },
    ],
  })
  expect(order()).toEqual([900, 301])
  expect(tables.stackAbilityOrder).not.toContain(2)
  tables = applyGsmToTables(tables, {
    zones: [{ zoneId: 50, type: 9, ownerSeatId: 0, objectInstanceIds: [] }],
    gameObjects: [ability(2)],
  })
  expect(order()).toEqual([900, 301])
  tables = applyGsmToTables(tables, { gameObjects: [{ ...ability(2), zoneId: 50 }] })
  tables = applyGsmToTables(tables, { gameObjects: [ability(2)] })
  expect(order()).toEqual([2, 900, 301])
  tables = applyGsmToTables(tables, {
    zones: [{ zoneId: 40, type: ZoneType.Stack, ownerSeatId: 0, objectInstanceIds: [301] }],
    gameObjects: [{ ...ability(900), zoneId: 50 }],
  })
  expect(order()).toEqual([2, 301])
  expect(tables.stackAbilityOrder).not.toContain(900)
})

test('authoritative membership retires fallback even before object deletion', () => {
  const ability = {
    instanceId: 302,
    grpId: 900001,
    type: GameObjectType.Ability,
    zoneId: 40,
    ownerSeatId: 1,
    controllerSeatId: 1,
  }
  const zone = (objectInstanceIds: number[]) => ({
    zoneId: 40,
    type: ZoneType.Stack,
    ownerSeatId: 0,
    objectInstanceIds,
  })
  let tables = applyGsmToTables(emptyTables(), {
    zones: [zone([301])],
    gameObjects: [
      { instanceId: 301, grpId: 75446, zoneId: 40, ownerSeatId: 1, controllerSeatId: 1 },
    ],
  })
  const order = () =>
    cardsInZone(tables, ZoneType.Stack, 0, [], new Map()).map((card) => card.instanceId)
  tables = applyGsmToTables(tables, { gameObjects: [ability] })
  expect(order()).toEqual([302, 301])
  tables = applyGsmToTables(tables, { zones: [zone([302, 301])] })
  expect(order()).toEqual([302, 301])
  expect(tables.stackAbilityOrder).toEqual([])
  tables = applyGsmToTables(tables, { zones: [zone([301])] })
  expect(order()).toEqual([301])
  expect(tables.objects.has(302)).toBe(true)
  tables = applyGsmToTables(tables, { gameObjects: [ability] })
  expect(order()).toEqual([301])
})

test('an ability listed outside the stack is not restored by its stale object zone', () => {
  let tables = applyGsmToTables(emptyTables(), {
    zones: [{ zoneId: 40, type: ZoneType.Stack, ownerSeatId: 0, objectInstanceIds: [] }],
    gameObjects: [
      {
        instanceId: 302,
        grpId: 900001,
        type: GameObjectType.Ability,
        zoneId: 40,
        ownerSeatId: 1,
        controllerSeatId: 1,
      },
    ],
  })
  expect(stackEntryCount(tables)).toBe(1)

  tables = applyGsmToTables(tables, {
    zones: [{ zoneId: 50, type: 9, ownerSeatId: 0, objectInstanceIds: [302] }],
  })
  expect(stackEntryCount(tables)).toBe(0)
})
