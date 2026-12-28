import { expect, test } from 'bun:test'
import { applyGsm, EMPTY_GAME_STATE, type GameState } from './gre-accumulator'
import { buildBoardProjection } from './gre-projection'
import { AnnotationType, type AnnotationInfo, type GameStateMessage } from '../generated/gre'
import type { CardMeta } from './gre-view-types'
import { seatMarkers } from './seat-state'

function count(
  id: number,
  seat: number,
  word: string,
  value: number,
  threshold?: number,
): AnnotationInfo {
  return {
    id,
    type: [AnnotationType.AbilityWordActive],
    affectorId: seat,
    affectedIds: [300 + id],
    details: [
      { key: 'AbilityWordName', valueString: [word] },
      ...(threshold == null ? [] : [{ key: 'threshold', valueInt32: [threshold] }]),
      { key: 'value', valueInt32: [value] },
    ],
  }
}

function designation(
  id: number,
  seat: number,
  designationType: number,
  extra: AnnotationInfo['details'] = [],
  affectedIds = [seat],
): AnnotationInfo {
  return {
    id,
    type: [AnnotationType.Designation],
    affectorId: seat,
    affectedIds,
    details: [{ key: 'DesignationType', valueInt32: [designationType] }, ...extra],
  }
}

function counter(id: number, seat: number, counterType: number, value: number): AnnotationInfo {
  return {
    id,
    type: [AnnotationType.Counter],
    affectedIds: [seat],
    details: [
      { key: 'count', valueInt32: [value] },
      { key: 'counter_type', valueInt32: [counterType] },
    ],
  }
}

function commander(id: number, seat: number, instanceId: number, grpId: number): AnnotationInfo[] {
  const details = [
    { key: 'CostIncrease', valueInt32: [0] },
    { key: 'DesignationType', valueInt32: [1] },
    { key: 'grpid', valueInt32: [grpId] },
  ]
  return [
    { id, type: [AnnotationType.Designation], affectorId: seat, affectedIds: [seat], details },
    {
      id: id + 1,
      type: [AnnotationType.Designation],
      affectorId: instanceId,
      affectedIds: [instanceId],
      details,
    },
  ]
}

function damage(source: number, recipient: number, amount: number, type = 1): AnnotationInfo {
  return {
    type: [AnnotationType.DamageDealt],
    affectorId: source,
    affectedIds: [recipient],
    details: [
      { key: 'damage', valueInt32: [amount] },
      { key: 'type', valueInt32: [type] },
      { key: 'markDamage', valueInt32: [1] },
    ],
  }
}

function gsm(gameStateId: number, extra: GameStateMessage): GameStateMessage {
  return {
    type: 2,
    gameStateId,
    players: [
      { systemSeatNumber: 1, lifeTotal: 20 },
      { systemSeatNumber: 2, lifeTotal: 20 },
    ],
    turnInfo: { turnNumber: 3, phase: 2, activePlayer: 1, priorityPlayer: 1 },
    ...extra,
  }
}

function plates(state: GameState, meta = new Map<number, CardMeta>()) {
  const board = buildBoardProjection(state, meta, false, state, state.commanderDamage)
  return { viewer: board.viewer.markers, opponent: board.opponent?.markers }
}

const keys = (markers: { key: string }[] | undefined) => markers?.map((marker) => marker.key)

test('public Forge counter totals update and clear on their own seat', () => {
  const player = { systemSeatNumber: 2, lifeTotal: 20 }
  const ticket = { key: 'enum:TICKET', name: 'Ticket', count: 1 }
  const added = applyGsm(
    EMPTY_GAME_STATE,
    gsm(10, {
      players: [
        { systemSeatNumber: 1, lifeTotal: 20 },
        { ...player, forgeCounters: [ticket] },
      ],
      persistentAnnotations: [counter(6, 2, 3, 1)],
    }),
  )
  expect(plates(added).viewer).toEqual([])
  expect(plates(added).opponent).toMatchObject([
    { key: 'counter:3', name: 'Poison', value: 1 },
    { key: 'counter:enum:TICKET', name: 'Ticket', value: 1 },
  ])

  const doubled = applyGsm(
    added,
    gsm(11, {
      players: [{ ...player, forgeCounters: [{ ...ticket, count: 2 }] }],
    }),
  )
  expect(plates(doubled).opponent?.at(-1)).toMatchObject({ key: 'counter:enum:TICKET', value: 2 })
  const cleared = applyGsm(doubled, gsm(12, { players: [player] }))
  expect(keys(plates(cleared).opponent)).toEqual(['counter:3'])
})

test('shows the Storied count, then the enduring story it gains, and keeps it after the count row leaves', () => {
  const counting = applyGsm(
    EMPTY_GAME_STATE,
    gsm(10, { persistentAnnotations: [count(7, 1, 'Storied', 2, 3)] }),
  )
  expect(plates(counting).viewer).toMatchObject([
    { kind: 'count', name: 'Storied', value: 2, threshold: 3 },
  ])

  const gained = applyGsm(
    counting,
    gsm(11, {
      persistentAnnotations: [count(7, 1, 'Storied', 3, 3), designation(8, 1, 25)],
    }),
  )
  expect(plates(gained).viewer).toMatchObject([
    { kind: 'designation', name: 'Enduring story', label: 'Story', value: null },
  ])

  const permanentLeft = applyGsm(gained, gsm(12, { diffDeletedPersistentAnnotationIds: [7] }))
  expect(plates(permanentLeft).viewer).toMatchObject([
    { name: 'Enduring story', description: expect.stringContaining('enduring story') },
  ])
  expect(plates(permanentLeft).opponent).toEqual([])
})

test("keeps the city's blessing on its seat while the other seat still counts toward it", () => {
  const markers = seatMarkers(
    [count(20, 2, 'Ascend', 8, 10), designation(21, 2, 6), count(22, 1, 'Ascend', 4, 10)],
    new Map(),
  )
  expect(markers.get(2)).toMatchObject([{ name: "City's blessing", icon: 'ms ms-ability-ascend' }])
  expect(markers.get(1)).toMatchObject([{ kind: 'count', name: 'Ascend', value: 4, threshold: 10 }])
})

test('reads every seat designation the core sends, with its value and its card', () => {
  const companion = new Map<number, CardMeta>([
    [7001, { grpId: 7001, name: 'Lurrus of the Dream-Den', imageUrl: 'lurrus.jpg' }],
  ])
  const markers = seatMarkers(
    [
      // Player speed names the seat, then the trigger holder the seat controls.
      designation(1, 1, 21, [{ key: 'value', valueInt32: [3] }], [1, 9001]),
      designation(2, 2, 7, [{ key: 'grpid', valueInt32: [7001] }]),
      designation(3, 2, 25),
    ],
    companion,
  )
  expect(markers.get(1)).toMatchObject([{ key: 'designation:21', name: 'Speed', value: 3 }])
  expect(markers.get(2)).toMatchObject([
    {
      key: 'designation:7',
      name: 'Companion: Lurrus of the Dream-Den',
      label: 'Companion',
      imageUrl: 'lurrus.jpg',
    },
    { key: 'designation:25', name: 'Enduring story' },
  ])
})

test('leaves out card designations, the commander seat row and types with no label', () => {
  expect(
    seatMarkers(
      [
        ...commander(30, 1, 412, 900),
        designation(32, 1, 15, [], [412]),
        // The Ring-bearer row names the seat as affector and the creature as affected.
        designation(33, 1, 14, [], [413]),
        designation(34, 2, 99),
        designation(35, 0, 10, [], [0]),
      ],
      new Map(),
    ),
  ).toEqual(new Map())
})

test('takes any seat-owned count with a value, and no label-only or card-owned row', () => {
  const markers = seatMarkers(
    [
      count(40, 1, 'Delirium', 3, 4),
      count(41, 2, 'NumberOfCreaturesYouControl', 5),
      count(42, 412, 'Threshold', 4, 7),
      {
        ...count(43, 1, 'Raid', 0),
        details: [{ key: 'AbilityWordName', valueString: ['Raid'] }],
      },
    ],
    new Map(),
  )
  expect(markers.get(1)).toMatchObject([
    { key: 'count:Delirium', icon: 'ms ms-ability-delirium', value: 3, threshold: 4 },
  ])
  expect(markers.get(2)).toMatchObject([
    { name: 'Number of creatures you control', value: 5, threshold: null, icon: null },
  ])
  expect(markers.has(412)).toBe(false)
})

test('takes every counter kind on a player and retires it with zero, deletion or full replacement', () => {
  const state = applyGsm(
    EMPTY_GAME_STATE,
    gsm(50, {
      persistentAnnotations: [counter(50, 1, 3, 5), counter(51, 2, 35, 2), counter(52, 1, 175, 4)],
    }),
  )
  expect(plates(state).viewer).toMatchObject([
    { key: 'counter:3', name: 'Poison', value: 5, icon: 'ms ms-ability-toxic' },
    { key: 'counter:175', name: 'Experience', value: 4, icon: null },
  ])
  expect(plates(state).opponent).toMatchObject([{ name: 'Energy', value: 2, icon: 'ms ms-energy' }])
  const removed = applyGsm(
    state,
    gsm(51, {
      persistentAnnotations: [counter(50, 1, 3, 0)],
      diffDeletedPersistentAnnotationIds: [51],
    }),
  )
  expect(keys(plates(removed).viewer)).toEqual(['counter:175'])
  expect(plates(removed).opponent).toEqual([])
  expect(plates(applyGsm(state, gsm(52, { type: 1 }))).viewer).toEqual([])
})

test('reads designation, value and threshold sent as uint32 details', () => {
  const markers = seatMarkers(
    [
      {
        ...count(60, 1, 'Storied', 0, 0),
        details: [
          { key: 'AbilityWordName', valueString: ['Storied'] },
          { key: 'threshold', valueUint32: [3] },
          { key: 'value', valueUint32: [2] },
        ],
      },
      { ...designation(61, 2, 0), details: [{ key: 'DesignationType', valueUint32: [6] }] },
    ],
    new Map(),
  )
  expect(markers.get(1)).toMatchObject([{ value: 2, threshold: 3 }])
  expect(markers.get(2)).toMatchObject([{ name: "City's blessing" }])
})

const KENRITH = 900
const ATRAXA = 901
const meta = new Map<number, CardMeta>([
  [KENRITH, { grpId: KENRITH, name: 'Kenrith, the Returned King', imageUrl: 'kenrith.jpg' }],
  [ATRAXA, { grpId: ATRAXA, name: "Atraxa, Praetors' Voice", imageUrl: 'atraxa.jpg' }],
])

function commanderGame(): GameState {
  return applyGsm(
    EMPTY_GAME_STATE,
    gsm(70, {
      type: 1,
      turnInfo: { turnNumber: 1, phase: 1, activePlayer: 1, priorityPlayer: 1 },
      persistentAnnotations: [...commander(70, 2, 500, KENRITH), ...commander(72, 1, 600, ATRAXA)],
    }),
  )
}

test("counts each commander's combat damage to a player, and only combat damage from commanders", () => {
  const hit = applyGsm(
    commanderGame(),
    gsm(71, {
      annotations: [damage(500, 1, 5), damage(501, 1, 3), damage(500, 1, 2, 2), damage(600, 2, 4)],
    }),
  )
  expect(plates(hit, meta).viewer).toMatchObject([
    {
      kind: 'commanderDamage',
      key: `commanderDamage:2:${KENRITH}`,
      name: 'Commander damage from Kenrith, the Returned King',
      value: 5,
      threshold: 21,
      imageUrl: 'kenrith.jpg',
    },
  ])
  expect(plates(hit, meta).opponent).toMatchObject([
    { value: 4, name: expect.stringContaining('Atraxa') },
  ])
  const again = applyGsm(hit, gsm(72, { annotations: [damage(500, 1, 4)] }))
  expect(plates(again, meta).viewer?.[0]?.value).toBe(9)
})

test('two copies of the same commander, one per player, keep separate totals', () => {
  const both = applyGsm(
    EMPTY_GAME_STATE,
    gsm(70, {
      type: 1,
      turnInfo: { turnNumber: 1, phase: 1, activePlayer: 1, priorityPlayer: 1 },
      gameObjects: [
        { instanceId: 500, grpId: KENRITH, ownerSeatId: 2, controllerSeatId: 1, zoneId: 28 },
        { instanceId: 600, grpId: KENRITH, ownerSeatId: 1, controllerSeatId: 1, zoneId: 28 },
      ],
      persistentAnnotations: [...commander(70, 2, 500, KENRITH), ...commander(72, 1, 600, KENRITH)],
    }),
  )
  // Seat 1 controls both: its own Kenrith and the one it took from seat 2.
  const hit = applyGsm(both, gsm(71, { annotations: [damage(500, 2, 3), damage(600, 2, 4)] }))
  expect(hit.commanderDamage).toEqual([
    { commanderSeatId: 2, grpId: KENRITH, recipientSeatId: 2, damage: 3 },
    { commanderSeatId: 1, grpId: KENRITH, recipientSeatId: 2, damage: 4 },
  ])
})

test('a commander that changes zones and returns adds to the same total', () => {
  const first = applyGsm(commanderGame(), gsm(71, { annotations: [damage(500, 1, 5)] }))
  // It dies, goes to the command zone and is cast again as a new instance.
  const recast = applyGsm(
    first,
    gsm(80, {
      diffDeletedPersistentAnnotationIds: [71],
      persistentAnnotations: [{ ...commander(70, 2, 700, KENRITH)[1]!, id: 90 }],
    }),
  )
  const second = applyGsm(recast, gsm(81, { annotations: [damage(700, 1, 4)] }))
  expect(plates(second, meta).viewer).toMatchObject([{ value: 9 }])
  expect(second.commanderDamage).toHaveLength(1)
})

test('a commander that dies to the combat damage it deals still counts it', () => {
  const lethal = applyGsm(
    commanderGame(),
    gsm(71, { annotations: [damage(500, 1, 6)], diffDeletedPersistentAnnotationIds: [71] }),
  )
  expect(plates(lethal, meta).viewer).toMatchObject([{ value: 6 }])
})

test('a Full frame keeps the totals; only a new game clears them', () => {
  const hit = applyGsm(commanderGame(), gsm(71, { annotations: [damage(500, 1, 5)] }))
  const resync = applyGsm(
    hit,
    gsm(90, { type: 1, persistentAnnotations: commander(70, 2, 500, KENRITH) }),
  )
  expect(plates(resync, meta).viewer).toMatchObject([{ value: 5 }])
  expect(EMPTY_GAME_STATE.commanderDamage).toEqual([])
})

test("a stream that joins after the first turn shows each commander's damage as unknown, never 0", () => {
  const joined = applyGsm(
    EMPTY_GAME_STATE,
    gsm(90, {
      type: 1,
      persistentAnnotations: [...commander(70, 2, 500, KENRITH), ...commander(72, 1, 600, ATRAXA)],
    }),
  )
  const hit = applyGsm(joined, gsm(91, { annotations: [damage(500, 1, 4)] }))
  expect(hit.commanderDamage).toBeNull()
  expect(plates(hit, meta).viewer).toMatchObject([
    { key: `commanderDamage:2:${KENRITH}`, value: null, unknown: true, threshold: 21 },
  ])
  expect(plates(hit, meta).opponent).toMatchObject([
    { name: expect.stringContaining('Atraxa'), unknown: true },
  ])
})

test('a projection without the totals, as when two states are compared, leaves commander damage out', () => {
  const hit = applyGsm(commanderGame(), gsm(71, { annotations: [damage(500, 1, 5)] }))
  expect(buildBoardProjection(hit, meta, false).viewer.markers).toEqual([])
})

test('the monarch marker follows its one row to the seat that takes the title', () => {
  const held = applyGsm(
    EMPTY_GAME_STATE,
    gsm(10, { persistentAnnotations: [designation(9, 1, 2)] }),
  )
  expect(plates(held).viewer).toMatchObject([{ kind: 'designation', name: 'Monarch' }])
  expect(plates(held).opponent).toEqual([])

  const taken = applyGsm(held, gsm(11, { persistentAnnotations: [designation(9, 2, 2)] }))
  expect(plates(taken).viewer).toEqual([])
  expect(plates(taken).opponent).toMatchObject([{ kind: 'designation', name: 'Monarch' }])
})
