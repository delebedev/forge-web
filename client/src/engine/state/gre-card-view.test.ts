import { expect, test } from 'bun:test'
import type { GreTables } from './gre-tables'
import { cardViewForAction } from './gre-card-view'
import { applyGsmToTables } from './gre-tables'
import { type CardMeta } from './gre-view-types'
import { cardsInZone } from './gre-zone-queries'
import { ActionType, GameObjectType, ZoneType } from '../generated/gre'

function emptyTables(): GreTables {
  return { objects: new Map(), zones: new Map(), players: new Map() }
}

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
