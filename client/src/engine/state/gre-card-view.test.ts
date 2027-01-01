import { expect, test } from 'bun:test'
import type { GreTables } from './gre-tables'
import { cardView, cardViewForAction } from './gre-card-view'
import { applyGsmToTables } from './gre-tables'
import { type CardMeta } from './gre-view-types'
import { cardsInZone } from './gre-zone-queries'
import {
  ActionType,
  CardColor,
  CardType,
  GameObjectType,
  SubType,
  ZoneType,
  type GameObjectInfo,
} from '../generated/gre'
import { cardBodyFromView, type ComposedCardBodyModel } from '@shared/cards/ComposedCardBody'

function emptyTables(): GreTables {
  return { objects: new Map(), zones: new Map(), players: new Map() }
}

test('a linked face can contain slashes in its own name', () => {
  const meta = new Map<number, CardMeta>([
    [1, { grpId: 1, name: 'Front', linkedFaceGrpIds: [2] }],
    [2, { grpId: 2, name: 'Back // Name', linkedFaceGrpIds: [1] }],
  ])
  const card = cardView({ instanceId: 10, grpId: 1 }, [], meta)
  expect(card?.linkedFaces?.map((face) => face.name)).toEqual(['Back // Name'])
})

test('catalogue face links keep split halves, adventures and MDFCs in the card reader', () => {
  const rows: CardMeta[] = [
    { grpId: 1, name: 'Fire // Ice', linkedFaceGrpIds: [2, 3] },
    { grpId: 2, name: 'Fire', linkedFaceGrpIds: [3] },
    { grpId: 3, name: 'Ice', linkedFaceGrpIds: [2] },
    { grpId: 4, name: 'Bonecrusher Giant', linkedFaceGrpIds: [5] },
    { grpId: 5, name: 'Stomp', linkedFaceGrpIds: [4] },
    { grpId: 6, name: 'Bala Ged Recovery', linkedFaceGrpIds: [7] },
    { grpId: 7, name: 'Bala Ged Sanctuary', linkedFaceGrpIds: [6] },
    { grpId: 8, name: 'Servo', linkedFaceGrpIds: [] },
    { grpId: 9, name: 'Lost Mine of Phandelver', linkedFaceGrpIds: [] },
  ]
  const meta = new Map(rows.map((row) => [row.grpId, row]))
  const faces = (grpId: number) =>
    cardView({ instanceId: 10, grpId }, [], meta)?.linkedFaces?.map((face) => face.name)
  expect(faces(1)).toEqual(['Fire', 'Ice'])
  expect(faces(2)).toEqual(['Ice'])
  expect(faces(4)).toEqual(['Stomp'])
  expect(faces(6)).toEqual(['Bala Ged Sanctuary'])
  expect(faces(8)).toBeUndefined()
  expect(faces(9)).toBeUndefined()
})

test('loyalty comparison reads the shown definition and hides a face-down definition', () => {
  const tables = applyGsmToTables(emptyTables(), {
    zones: [{ zoneId: 28, type: ZoneType.Battlefield, objectInstanceIds: [100, 101] }],
    gameObjects: [
      { instanceId: 100, grpId: 10, zoneId: 28, ownerSeatId: 1, controllerSeatId: 1 },
      {
        instanceId: 101,
        grpId: 10,
        zoneId: 28,
        ownerSeatId: 1,
        controllerSeatId: 1,
        isFacedown: true,
      },
    ],
  })
  const meta = new Map<number, CardMeta>([
    [
      10,
      {
        grpId: 10,
        linkedFaceGrpIds: [11],
        loyaltyAbilityGrpIds: [9],
        abilities: {
          9: { text: 'Draw a card.', loyaltyCost: '+1' },
        },
      },
    ],
    [
      11,
      {
        grpId: 11,
        loyaltyAbilityGrpIds: [7, 6],
        abilities: {
          6: { text: 'Scry 1.', loyaltyCost: '0' },
          7: { text: 'Draw a card.', loyaltyCost: '−X' },
          8: { text: 'Draw a card.', loyaltyCost: '−1' },
        },
      },
    ],
  ])
  tables.copyDefinitions = new Map([[100, 11]])
  const [shown, hidden] = cardsInZone(tables, ZoneType.Battlefield, 1, [], meta)
  expect(shown?.loyaltyAbilities).toEqual([
    { grpId: 7, cost: '−X', text: 'Draw a card.' },
    { grpId: 6, cost: '0', text: 'Scry 1.' },
  ])
  expect(hidden?.loyaltyAbilities).toBeUndefined()
})

test('Vehicle inspection keeps printed stats while battlefield stats follow creature state', () => {
  const tables = applyGsmToTables(emptyTables(), {
    zones: [
      { zoneId: 31, type: ZoneType.Hand, ownerSeatId: 1, objectInstanceIds: [100] },
      { zoneId: 27, type: ZoneType.Stack, objectInstanceIds: [101] },
      { zoneId: 28, type: ZoneType.Battlefield, objectInstanceIds: [102, 103] },
    ],
    gameObjects: [
      { instanceId: 100, grpId: 10, zoneId: 31, ownerSeatId: 1, cardTypes: [1] },
      { instanceId: 101, grpId: 10, zoneId: 27, ownerSeatId: 1, cardTypes: [1] },
      { instanceId: 102, grpId: 10, zoneId: 28, ownerSeatId: 1, cardTypes: [1] },
      {
        instanceId: 103,
        grpId: 10,
        zoneId: 28,
        ownerSeatId: 1,
        cardTypes: [1, 2],
        power: { value: 6 },
        toughness: { value: 6 },
      },
    ],
  })
  const meta = new Map<number, CardMeta>([
    [
      10,
      {
        grpId: 10,
        name: 'Test Vehicle',
        types: 'Artifact',
        subtypes: 'Vehicle',
        power: '3',
        toughness: '3',
      },
    ],
  ])
  expect(cardsInZone(tables, ZoneType.Hand, 1, [], meta)[0]?.powerToughness).toBe('3/3')
  expect(cardsInZone(tables, ZoneType.Stack, 1, [], meta)[0]?.powerToughness).toBe('3/3')
  expect(
    cardViewForAction({ instanceId: 100, grpId: 10, actionType: ActionType.Cast }, tables, meta)
      ?.powerToughness,
  ).toBe('3/3')
  expect(
    cardsInZone(tables, ZoneType.Battlefield, 1, [], meta).map((card) => card.powerToughness),
  ).toEqual(['', '6/6'])
})

test('A stack card says its details are pending until its metadata loads', () => {
  // An opponent's spell cast from hand: its grpId arrives before the catalog has its details.
  const tables = applyGsmToTables(emptyTables(), {
    zones: [{ zoneId: 27, type: ZoneType.Stack, objectInstanceIds: [235] }],
    gameObjects: [{ instanceId: 235, grpId: 75, zoneId: 27, ownerSeatId: 2, controllerSeatId: 2 }],
  })
  const [pending] = cardsInZone(tables, ZoneType.Stack, 1, [], new Map())
  expect(pending).toMatchObject({ name: 'Card', detailsPending: true })
  const loaded = new Map<number, CardMeta>([[75, { grpId: 75, name: 'Opt' }]])
  const [card] = cardsInZone(tables, ZoneType.Stack, 1, [], loaded)
  expect(card?.name).toBe('Opt')
  expect(card?.detailsPending).toBeUndefined()
})

test("A face-down stack card is not pending: its identity never loads, and its ability's isn't", () => {
  const tables = applyGsmToTables(emptyTables(), {
    zones: [
      { zoneId: 27, type: ZoneType.Stack, objectInstanceIds: [237, 236] },
      { zoneId: 28, type: ZoneType.Battlefield, objectInstanceIds: [235] },
    ],
    gameObjects: [
      {
        instanceId: 235,
        grpId: 3,
        zoneId: 28,
        ownerSeatId: 2,
        controllerSeatId: 2,
        isFacedown: true,
      },
      {
        instanceId: 236,
        grpId: 3,
        zoneId: 27,
        ownerSeatId: 2,
        controllerSeatId: 2,
        isFacedown: true,
      },
      {
        instanceId: 237,
        grpId: 9,
        type: GameObjectType.Ability,
        zoneId: 27,
        parentId: 235,
        controllerSeatId: 2,
      },
    ],
  })
  const views = cardsInZone(tables, ZoneType.Stack, 1, [], new Map())
  expect(views.map((card) => card.detailsPending)).toEqual([undefined, undefined])
})

test("A stack ability is pending while its source's details load", () => {
  const tables = applyGsmToTables(emptyTables(), {
    zones: [
      { zoneId: 27, type: ZoneType.Stack, objectInstanceIds: [237] },
      { zoneId: 28, type: ZoneType.Battlefield, objectInstanceIds: [235] },
    ],
    gameObjects: [
      { instanceId: 235, grpId: 75, zoneId: 28, ownerSeatId: 2, controllerSeatId: 2 },
      {
        instanceId: 237,
        grpId: 9,
        type: GameObjectType.Ability,
        zoneId: 27,
        parentId: 235,
        controllerSeatId: 2,
      },
    ],
  })
  expect(cardsInZone(tables, ZoneType.Stack, 1, [], new Map())[0]?.detailsPending).toBe(true)
  const loaded = new Map<number, CardMeta>([[75, { grpId: 75, name: 'Krosan Tusker' }]])
  expect(cardsInZone(tables, ZoneType.Stack, 1, [], loaded)[0]?.detailsPending).toBeUndefined()
})

test("A card is drawn in its object's current colour, else in its catalog colour", () => {
  const meta = new Map<number, CardMeta>([
    [10, { grpId: 10, name: 'Craw Wurm', types: 'Creature', manaCost: '{4}{G}{G}' }],
    [11, { grpId: 11, name: 'Boros Recruit', types: 'Creature', manaCost: '{R/W}' }],
    [12, { grpId: 12, name: 'Sol Ring', types: 'Artifact', manaCost: '{1}' }],
    [13, { grpId: 13, name: 'Taiga', types: 'Land', subtypes: 'Mountain Forest' }],
    [14, { grpId: 14, name: 'Forest', types: 'Basic Land', subtypes: 'Forest' }],
  ])
  const creature = [CardType.Creature]
  const { White, Blue, Red, Green, Colorless } = CardColor
  const cases: Array<[Partial<GameObjectInfo>, ComposedCardBodyModel['frame']]> = [
    // The object's colour differs from the catalog card's.
    [{ grpId: 10, cardTypes: creature, color: [White] }, 'white'],
    [{ grpId: 10, cardTypes: creature, color: [White, Blue] }, 'multicolor'],
    [{ grpId: 14, cardTypes: [CardType.Land], color: [Blue] }, 'blue'],
    // Card types without a colour state a colourless object, however that is written.
    [{ grpId: 10, cardTypes: creature }, 'colorless'],
    [{ grpId: 10, cardTypes: creature, color: [] }, 'colorless'],
    [{ grpId: 10, cardTypes: creature, color: [Colorless] }, 'colorless'],
    // An object that states no characteristics keeps the catalog colour.
    [{ grpId: 10 }, 'green'],
    // Unchanged cards keep their frames.
    [{ grpId: 10, cardTypes: creature, color: [Green] }, 'green'],
    [{ grpId: 11, cardTypes: creature, color: [White, Red] }, 'multicolor'],
    [{ grpId: 12, cardTypes: [CardType.Artifact] }, 'colorless'],
    [
      {
        grpId: 13,
        cardTypes: [CardType.Land],
        subtypes: [SubType.Mountain, SubType.Forest],
      },
      'multicolor',
    ],
    [{ grpId: 13 }, 'multicolor'],
    [{ grpId: 14 }, 'green'],
    [{ grpId: 3, cardTypes: creature, color: [Green], isFacedown: true }, 'colorless'],
  ]
  const tables = applyGsmToTables(emptyTables(), {
    zones: [
      { zoneId: 28, type: ZoneType.Battlefield, objectInstanceIds: cases.map((_, i) => 100 + i) },
    ],
    gameObjects: cases.map(([object], i) => ({
      instanceId: 100 + i,
      zoneId: 28,
      ownerSeatId: 1,
      ...object,
    })),
  })
  const frames = cardsInZone(tables, ZoneType.Battlefield, 1, [], meta).map(
    (card) => cardBodyFromView(card).frame,
  )
  expect(frames).toEqual(cases.map(([, frame]) => frame))
})

test("An action on a card's other face is drawn in that face's colour", () => {
  const tables = applyGsmToTables(emptyTables(), {
    zones: [{ zoneId: 31, type: ZoneType.Hand, ownerSeatId: 1, objectInstanceIds: [100] }],
    gameObjects: [
      {
        instanceId: 100,
        grpId: 10,
        zoneId: 31,
        ownerSeatId: 1,
        cardTypes: [CardType.Creature],
        color: [CardColor.White],
      },
    ],
  })
  const meta = new Map<number, CardMeta>([
    [10, { grpId: 10, name: 'Front', types: 'Creature', manaCost: '{W}' }],
    [11, { grpId: 11, name: 'Back', types: 'Sorcery', manaCost: '{B}' }],
  ])
  const frame = (grpId: number) =>
    cardBodyFromView(
      cardViewForAction({ instanceId: 100, grpId, actionType: ActionType.Cast }, tables, meta)!,
    ).frame
  expect([frame(10), frame(11)]).toEqual(['white', 'black'])
})

test('An offered face takes nothing from the creature the card is now', () => {
  const live = {
    zoneId: 33,
    ownerSeatId: 1,
    cardTypes: [CardType.Creature],
    subtypes: [SubType.Spirit],
    color: [CardColor.White, CardColor.Blue],
    power: { value: 4 },
    toughness: { value: 4 },
  }
  const tables = applyGsmToTables(emptyTables(), {
    zones: [{ zoneId: 33, type: ZoneType.Graveyard, ownerSeatId: 1, objectInstanceIds: [100] }],
    gameObjects: [{ ...live, instanceId: 100, grpId: 10, name: 10 }],
  })
  const meta = new Map<number, CardMeta>([
    [10, { grpId: 10, titleId: 10, name: 'Front', types: 'Creature', power: '4', toughness: '4' }],
    [11, { grpId: 11, titleId: 11, name: 'Aura', types: 'Enchantment', subtypes: 'Aura' }],
    [
      12,
      {
        grpId: 12,
        titleId: 12,
        name: 'Beast',
        types: 'Creature',
        subtypes: 'Beast',
        manaCost: '{B}',
        power: '6',
        toughness: '5',
        rulesText: 'Trample',
        imageUrl: '/beast.webp',
      },
    ],
  ])
  const view = (grpId: number) =>
    cardViewForAction({ instanceId: 100, grpId, actionType: ActionType.Cast }, tables, meta)!
  expect(view(11)).toMatchObject({
    instanceId: 100,
    name: 'Aura',
    typeLine: 'Enchantment — Aura',
    powerToughness: '',
  })
  expect(view(12)).toMatchObject({
    name: 'Beast',
    typeLine: 'Creature — Beast',
    powerToughness: '6/5',
    rulesText: 'Trample',
    artwork: { imageUrl: '/beast.webp' },
  })
  expect(cardBodyFromView(view(12)).frame).toBe('black')
})

test('An offer of the face a card shows keeps its live characteristics', () => {
  const live = {
    zoneId: 33,
    ownerSeatId: 1,
    cardTypes: [CardType.Artifact, CardType.Creature],
    subtypes: [SubType.Bear],
    color: [CardColor.Green],
    power: { value: 3 },
    toughness: { value: 3 },
  }
  const tables: GreTables = {
    ...applyGsmToTables(emptyTables(), {
      zones: [
        { zoneId: 33, type: ZoneType.Graveyard, ownerSeatId: 1, objectInstanceIds: [100, 101] },
      ],
      gameObjects: [
        { ...live, instanceId: 100, grpId: 10, name: 10 },
        { ...live, instanceId: 101, grpId: 20, name: 10 },
      ],
    }),
    copyDefinitions: new Map([[101, 10]]),
  }
  const meta = new Map<number, CardMeta>([
    [10, { grpId: 10, titleId: 10, name: 'Bears', types: 'Creature', power: '2', toughness: '2' }],
    [20, { grpId: 20, titleId: 20, name: 'Clone', types: 'Creature', power: '0', toughness: '0' }],
  ])
  const live3 = { name: 'Bears', typeLine: 'Artifact Creature — Bear', powerToughness: '3/3' }
  const offers: Array<[number, number]> = [
    [100, 10],
    // A copy is offered under the definition it shows.
    [101, 10],
  ]
  for (const [instanceId, grpId] of offers) {
    expect(
      cardViewForAction({ instanceId, grpId, actionType: ActionType.Cast }, tables, meta),
    ).toMatchObject({ instanceId, ...live3, colors: ['G'] })
  }
})

test('An offer of a face-down exiled card describes the offered spell and keeps the card hidden', () => {
  const tables = applyGsmToTables(emptyTables(), {
    zones: [{ zoneId: 30, type: ZoneType.Exile, objectInstanceIds: [100, 101] }],
    gameObjects: [100, 101].map((instanceId) => ({
      instanceId,
      grpId: 3,
      zoneId: 30,
      ownerSeatId: 1,
      isFacedown: true,
      cardTypes: [CardType.Creature],
      power: { value: 2 },
      toughness: { value: 2 },
    })),
  })
  const known: CardMeta = { grpId: 10, titleId: 10, name: 'Doomskar', types: 'Sorcery' }
  const view = (instanceId: number, meta: Map<number, CardMeta>) =>
    cardViewForAction({ instanceId, grpId: 10, actionType: ActionType.Cast }, tables, meta)
  expect(view(100, new Map([[10, known]]))).toMatchObject({
    faceDown: true,
    typeLine: 'Sorcery',
    powerToughness: '',
  })
  expect(view(101, new Map())).toMatchObject({ faceDown: true, name: 'Card', typeLine: '' })
})
