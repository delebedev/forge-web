import { expect, test } from 'bun:test'
import type { GreTables } from './gre-tables'
import {
  attackCandidateView,
  blockCandidateView,
  damageAssignerCandidateView,
  groupCandidateView,
  groupSpecView,
  searchCandidateView,
  selectNCandidateView,
} from './gre-candidates'
import { applyGsmToTables } from './gre-tables'
import { cardsInZone } from './gre-zone-queries'
import { AttackState, DamageRecType, ZoneType, type DamageRecipient } from '../generated/gre'

function emptyTables(): GreTables {
  return { objects: new Map(), zones: new Map(), players: new Map() }
}

test('Attack candidate selector labels selectable attackers', () => {
  const tables = applyGsmToTables(emptyTables(), {
    zones: [{ zoneId: 20, type: ZoneType.Battlefield, ownerSeatId: 0, objectInstanceIds: [300] }],
    gameObjects: [
      {
        instanceId: 300,
        grpId: 75446,
        zoneId: 20,
        ownerSeatId: 1,
        controllerSeatId: 1,
        attackState: AttackState.Attacking,
      },
    ],
  })

  const card = cardsInZone(
    tables,
    ZoneType.Battlefield,
    1,
    [],
    new Map([[75446, { grpId: 75446, name: 'Goblin' }]]),
  )[0]
  expect(card?.attacking).toBe(true)
  const defender: DamageRecipient = { type: DamageRecType.Team, playerSystemSeatId: 2 }
  expect(
    attackCandidateView(
      { attackerInstanceId: 300 },
      1,
      defender,
      1,
      new Set(['300:1:1:0:2:0']),
      tables,
      new Map([[75446, { grpId: 75446, name: 'Goblin' }]]),
    ),
  ).toEqual({
    attackerInstanceId: 300,
    optionIndex: 1,
    damageRecipient: defender,
    damageRecipientKey: '1:0:2:0',
    damageRecipientName: 'Opponent',
    grpId: 75446,
    name: 'Goblin',
    selected: true,
  })
  expect(
    attackCandidateView({ attackerInstanceId: 300 }, 1, defender, 2, new Set(), tables, new Map())
      ?.damageRecipientName,
  ).toBe('You')
})

test('Block candidate selector labels blocker assignments', () => {
  const tables = applyGsmToTables(emptyTables(), {
    zones: [
      { zoneId: 20, type: ZoneType.Battlefield, ownerSeatId: 0, objectInstanceIds: [300, 400] },
    ],
    gameObjects: [
      { instanceId: 300, grpId: 69953, zoneId: 20, ownerSeatId: 1, controllerSeatId: 1 },
      {
        instanceId: 400,
        grpId: 93968,
        zoneId: 20,
        ownerSeatId: 2,
        controllerSeatId: 2,
        attackState: AttackState.Attacking,
      },
    ],
  })
  const meta = new Map([
    [69953, { grpId: 69953, name: 'Centaur Courser' }],
    [93968, { grpId: 93968, name: 'Juggernaut' }],
  ])

  expect(
    blockCandidateView(
      { blockerInstanceId: 300, attackerInstanceIds: [400], maxAttackers: 1 },
      new Map([[300, 400]]),
      tables,
      meta,
    ),
  ).toEqual({
    blockerInstanceId: 300,
    blockerGrpId: 69953,
    blockerName: 'Centaur Courser',
    maxAttackers: 1,
    attackers: [{ attackerInstanceId: 400, grpId: 93968, name: 'Juggernaut', selected: true }],
  })
})

test('Damage assignment selector labels blockers and defender slots', () => {
  const tables = applyGsmToTables(emptyTables(), {
    zones: [
      { zoneId: 20, type: ZoneType.Battlefield, ownerSeatId: 0, objectInstanceIds: [300, 400] },
    ],
    gameObjects: [
      { instanceId: 300, grpId: 700, zoneId: 20, ownerSeatId: 1, controllerSeatId: 1 },
      { instanceId: 400, grpId: 701, zoneId: 20, ownerSeatId: 2, controllerSeatId: 2 },
    ],
  })
  const meta = new Map([
    [700, { grpId: 700, name: 'Charging Monstrosaur' }],
    [701, { grpId: 701, name: 'Grizzly Bears' }],
  ])

  expect(
    damageAssignerCandidateView(
      {
        instanceId: 300,
        totalDamage: 5,
        assignments: [
          { instanceId: 400, minDamage: 2, assignedDamage: 2 },
          { instanceId: 2, maxDamage: 3, assignedDamage: 3 },
        ],
      },
      new Map([['300:2', 1]]),
      tables,
      meta,
      1,
      7,
    ),
  ).toEqual({
    interactionKey: 7,
    instanceId: 300,
    canIgnoreBlockers: false,
    grpId: 700,
    name: 'Charging Monstrosaur',
    totalDamage: 5,
    assignedTotal: 3,
    assignments: [
      {
        interactionKey: 7,
        instanceId: 400,
        grpId: 701,
        name: 'Grizzly Bears',
        minDamage: 2,
        maxDamage: 0,
        assignedDamage: 2,
        isDefender: false,
      },
      {
        interactionKey: 7,
        instanceId: 2,
        grpId: 0,
        name: 'Opponent',
        minDamage: 0,
        maxDamage: 3,
        assignedDamage: 1,
        isDefender: true,
      },
    ],
  })
})

test('Card selectors expose sideboard cards for SelectN prompts', () => {
  const tables = applyGsmToTables(emptyTables(), {
    zones: [{ zoneId: 34, type: ZoneType.Sideboard, ownerSeatId: 1, objectInstanceIds: [401] }],
    gameObjects: [
      { instanceId: 401, grpId: 76393, zoneId: 34, ownerSeatId: 1, controllerSeatId: 1 },
    ],
  })
  const meta = new Map([[76393, { grpId: 76393, name: 'Environmental Sciences' }]])

  expect(cardsInZone(tables, ZoneType.Sideboard, 1, [], meta)[0]?.name).toBe(
    'Environmental Sciences',
  )
  expect(selectNCandidateView(401, new Set([401]), tables, meta)).toMatchObject({
    instanceId: 401,
    name: 'Environmental Sciences',
    zoneType: ZoneType.Sideboard,
    selected: true,
    staticChoice: false,
  })
})

test('SelectN static-list candidates expose static choice labels', () => {
  for (const staticList of [1, 6]) {
    for (const listType of [1, 3]) {
      for (const [id, name] of [
        [0, 'Colorless'],
        [4, 'Red'],
      ] as const) {
        expect(
          selectNCandidateView(id, new Set([id]), emptyTables(), new Map(), listType, staticList),
        ).toMatchObject({
          instanceId: id,
          name,
          selected: true,
          staticChoice: true,
        })
      }
    }
  }
  for (const listType of [1, 3]) {
    for (const [id, name] of [
      [2, 'Creature'],
      [5, 'Land'],
    ] as const) {
      expect(
        selectNCandidateView(id, new Set([id]), emptyTables(), new Map(), listType, 4),
      ).toMatchObject({ instanceId: id, name, selected: true, staticChoice: true })
    }
  }
  expect(selectNCandidateView(34, new Set([34]), emptyTables(), new Map(), 1, 5)).toMatchObject({
    instanceId: 34,
    name: 'Goblin',
    selected: true,
    staticChoice: true,
  })
  expect(selectNCandidateView(4, new Set(), emptyTables(), new Map(), 3, 6)).toMatchObject({
    instanceId: 4,
    name: 'Red',
    selected: false,
    staticChoice: true,
  })

  const tables = applyGsmToTables(emptyTables(), {
    zones: [{ zoneId: 10, type: ZoneType.Hand, ownerSeatId: 1, objectInstanceIds: [101] }],
    gameObjects: [
      { instanceId: 101, grpId: 102738, zoneId: 10, ownerSeatId: 1, controllerSeatId: 1 },
    ],
  })
  expect(
    selectNCandidateView(
      101,
      new Set(),
      tables,
      new Map([[102738, { grpId: 102738, name: 'Mountain' }]]),
      1,
      6,
    ),
  ).toMatchObject({
    instanceId: 101,
    name: 'Mountain',
    zoneType: ZoneType.Hand,
    staticChoice: false,
  })
})

test('SelectN static subset values keep their labels when an object shares the id', () => {
  const tables = applyGsmToTables(emptyTables(), {
    zones: [{ zoneId: 28, type: ZoneType.Battlefield, ownerSeatId: 1, objectInstanceIds: [448] }],
    gameObjects: [
      { instanceId: 448, grpId: 102738, zoneId: 28, ownerSeatId: 1, controllerSeatId: 1 },
    ],
  })
  expect(
    selectNCandidateView(
      448,
      new Set(),
      tables,
      new Map([[102738, { grpId: 102738, name: 'Mountain' }]]),
      3,
      5,
    ),
  ).toMatchObject({ instanceId: 448, name: 'Hero', grpId: 0, zoneType: 0, staticChoice: true })
})

test('SelectN static-list color labels cover open color prompts', () => {
  expect(
    [1, 2, 3, 4, 5].map(
      (id) => selectNCandidateView(id, new Set(), emptyTables(), new Map(), 1, 6)?.name,
    ),
  ).toEqual(['White', 'Blue', 'Black', 'Red', 'Green'])
})

test('SelectN parity candidates preserve zero as Even', () => {
  expect(
    [0, 1].map((id) => selectNCandidateView(id, new Set([0]), emptyTables(), new Map(), 1, 14)),
  ).toMatchObject([
    { instanceId: 0, name: 'Even', selected: true, staticChoice: true },
    { instanceId: 1, name: 'Odd', selected: false, staticChoice: true },
  ])
})

test('SelectN static subsets resolve arbitrary subtype and card names', () => {
  expect(selectNCandidateView(200, new Set(), emptyTables(), new Map(), 3, 5)).toMatchObject({
    name: 'Mirrodin',
    staticChoice: true,
  })
  expect(
    selectNCandidateView(
      488161,
      new Set(),
      emptyTables(),
      new Map([[488161, { grpId: 488161, name: 'Named card' }]]),
      3,
      13,
    ),
  ).toMatchObject({ grpId: 488161, name: 'Named card', staticChoice: true })
})

test('Search candidate selector marks legal searched cards', () => {
  const tables = applyGsmToTables(emptyTables(), {
    zones: [{ zoneId: 32, type: ZoneType.Library, ownerSeatId: 1, objectInstanceIds: [501, 502] }],
    gameObjects: [
      { instanceId: 501, grpId: 75556, zoneId: 32, ownerSeatId: 1, controllerSeatId: 1 },
      { instanceId: 502, grpId: 75446, zoneId: 32, ownerSeatId: 1, controllerSeatId: 1 },
    ],
  })
  const meta = new Map([
    [75556, { grpId: 75556, name: 'Plains' }],
    [75446, { grpId: 75446, name: 'Lightning Bolt' }],
  ])

  expect(searchCandidateView(501, new Set([501]), new Set([501]), tables, meta)).toMatchObject({
    instanceId: 501,
    name: 'Plains',
    zoneType: ZoneType.Library,
    selected: true,
    sought: true,
  })
  expect(searchCandidateView(502, new Set([501]), new Set([501]), tables, meta)).toMatchObject({
    instanceId: 502,
    name: 'Lightning Bolt',
    zoneType: ZoneType.Library,
    selected: false,
    sought: false,
  })
})

test('Group selectors label candidates and destination specs', () => {
  const tables = applyGsmToTables(emptyTables(), {
    zones: [{ zoneId: 32, type: ZoneType.Library, ownerSeatId: 1, objectInstanceIds: [501] }],
    gameObjects: [
      { instanceId: 501, grpId: 79334, zoneId: 32, ownerSeatId: 1, controllerSeatId: 1 },
    ],
  })
  const meta = new Map([[79334, { grpId: 79334, name: 'Grizzly Bears' }]])

  expect(groupCandidateView(501, new Map([[501, 1]]), tables, meta)).toEqual({
    instanceId: 501,
    grpId: 79334,
    name: 'Grizzly Bears',
    selectedGroup: 1,
  })
  expect(
    groupSpecView(
      { lowerBound: 0, upperBound: 1, zoneType: ZoneType.Library, subZoneType: 2 },
      1,
      1,
    ),
  ).toEqual({
    index: 1,
    label: 'Library / Bottom',
    zoneType: ZoneType.Library,
    subZoneType: 2,
    lowerBound: 0,
    upperBound: 1,
    count: 1,
  })
})
