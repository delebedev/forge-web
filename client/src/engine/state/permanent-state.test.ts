import { expect, test } from 'bun:test'
import { applyGsm, EMPTY_GAME_STATE } from './gre-accumulator'
import { buildBoardProjection } from './gre-projection'
import type { CardMeta } from './gre-view-types'
import { grantedKeywordRow } from '../testing/granted-keyword-row'
import {
  AnnotationType,
  GameObjectType,
  GameStateType,
  Visibility,
  ZoneType,
  type AnnotationInfo,
  type GameObjectInfo,
} from '../generated/gre'

function counter(id: number, type: number, count: number): AnnotationInfo {
  return {
    id,
    type: type === 1 ? [5, 6, 14] : [14],
    affectedIds: [101],
    details: [
      { key: 'counter_type', valueInt32: [type] },
      { key: 'count', valueInt32: [count] },
    ],
  }
}
function initial() {
  return applyGsm(EMPTY_GAME_STATE, {
    type: GameStateType.Full,
    gameStateId: 1,
    players: [
      { systemSeatNumber: 1, lifeTotal: 20 },
      { systemSeatNumber: 2, lifeTotal: 20 },
    ],
    zones: [{ zoneId: 30, type: ZoneType.Battlefield, objectInstanceIds: [101, 102] }],
    gameObjects: [
      {
        instanceId: 101,
        grpId: 101,
        controllerSeatId: 1,
        power: { value: 5 },
        toughness: { value: 5 },
      },
      { instanceId: 102, grpId: 102, controllerSeatId: 2 },
    ],
    persistentAnnotations: [
      { id: 1, type: [20], affectorId: 102, affectedIds: [101] },
      counter(2, 1, 3),
      counter(3, 172, 2),
    ],
  })
}
const project = (state: ReturnType<typeof initial>) => buildBoardProjection(state, new Map(), false)

test('projects cross-controller attachments and counter totals without altering server power/toughness', () => {
  const board = project(initial())
  expect(board.opponentBattlefield[0]?.attachedTo).toEqual({ kind: 'permanent', instanceId: 101 })
  expect(board.battlefield[0]?.powerToughness).toBe('5/5')
  expect(board.battlefield[0]?.modifiedStats).toBe('both')
  expect(board.battlefield[0]?.counters).toEqual([
    { type: 1, name: '+1/+1', count: 3 },
    { type: 172, name: 'Stun', count: 2 },
  ])
})

test('independent power and toughness modifiers expire without comparing to a printed base', () => {
  const power: AnnotationInfo = { id: 4, type: [5, 51], affectedIds: [101] }
  const toughness: AnnotationInfo = { id: 5, type: [6, 51], affectedIds: [101] }
  const state = applyGsm(initial(), {
    diffDeletedPersistentAnnotationIds: [2],
    persistentAnnotations: [power, toughness],
  })
  expect(project(state).battlefield[0]?.modifiedStats).toBe('both')
  const next = applyGsm(state, { diffDeletedPersistentAnnotationIds: [5] })
  expect(project(next).battlefield[0]?.modifiedStats).toBe('power')
  const base = applyGsm(next, { diffDeletedPersistentAnnotationIds: [4] })
  expect(project(base).battlefield[0]?.modifiedStats).toBeUndefined()
})

test('a remembered type or colour stays on its permanent until the row retires', () => {
  const linkInfo = (id: number, affectedIds: number[], kind: string): AnnotationInfo => ({
    id,
    type: [40],
    affectorId: 102,
    affectedIds,
    details: [
      { key: 'LinkType', valueInt32: [3] },
      { key: 'ChooseLinkType', valueString: [kind] },
    ],
  })
  const state = applyGsm(initial(), {
    persistentAnnotations: [linkInfo(7, [6, 9], 'Type'), linkInfo(8, [5], 'Color')],
  })
  expect(project(state).opponentBattlefield[0]?.chosenValues).toEqual([
    { kind: 'type', label: 'Bear' },
    { kind: 'color', label: 'Green' },
  ])
  const retired = applyGsm(state, { diffDeletedPersistentAnnotationIds: [7, 8] })
  expect(project(retired).opponentBattlefield[0]?.chosenValues).toBeUndefined()
})

test('diff replaces counter totals, ignores deltas, and retires deleted relationships', () => {
  const state = applyGsm(initial(), {
    annotations: [{ ...counter(90, 1, 1), type: [16] }],
    persistentAnnotations: [counter(2, 1, 4), counter(3, 172, 0)],
    diffDeletedPersistentAnnotationIds: [1],
  })
  const board = project(state)
  expect(board.battlefield[0]?.counters).toEqual([{ type: 1, name: '+1/+1', count: 4 }])
  expect(board.opponentBattlefield[0]?.attachedTo).toBeUndefined()
  const deleted = project(applyGsm(state, { diffDeletedPersistentAnnotationIds: [2] }))
  expect(deleted.battlefield[0]?.counters).toEqual([])
})

test('projects active packed keyword grants and retires them without duplicating printed keywords', () => {
  const state = applyGsm(initial(), {
    gameObjects: [
      {
        instanceId: 101,
        grpId: 101,
        controllerSeatId: 1,
        uniqueAbilities: [
          { id: 50, grpId: grantedKeywordRow('Haste') },
          { id: 51, grpId: grantedKeywordRow('Hexproof') },
          { id: 52, grpId: 300001 },
        ],
      },
    ],
    persistentAnnotations: [
      {
        id: 10,
        type: [9, 51],
        affectedIds: [101],
        details: [
          { key: 'grpid', valueInt32: [grantedKeywordRow('Haste')] },
          { key: 'grpid', valueInt32: [grantedKeywordRow('Hexproof')] },
          { key: 'grpid', valueInt32: [9999] },
          { key: 'grpid', valueInt32: [300001] },
        ],
      },
    ],
  })
  const meta = new Map([
    [101, { grpId: 101, name: 'Creature', keywords: ['Flying', 'Haste'] }],
    [
      102,
      {
        grpId: 102,
        name: 'Grant source',
        abilities: {
          300001: {
            keyword: 'Flanking',
            text: 'A blocker without flanking gets -1/-1 until end of turn.',
          },
        },
      },
    ],
  ])

  const active = buildBoardProjection(state, meta, false).battlefield[0]
  expect(active?.keywords).toEqual(['Flying', 'Haste', 'Hexproof', 'Flanking'])
  expect(active?.grantedKeywords).toEqual(['Haste', 'Hexproof', 'Flanking'])
  expect(active?.mechanicHelp).toEqual([
    {
      keyword: 'Flanking',
      title: 'Flanking',
      description: 'A blocker without flanking gets -1/-1 until end of turn.',
      granted: true,
    },
  ])

  const retired = applyGsm(state, { diffDeletedPersistentAnnotationIds: [10] })
  expect(buildBoardProjection(retired, meta, false).battlefield[0]?.keywords).toEqual([
    'Flying',
    'Haste',
  ])
  expect(buildBoardProjection(retired, meta, false).battlefield[0]?.mechanicHelp).toEqual([])
})

test("each granted Protection shows its own ability text, not another card's", () => {
  const creature = (instanceId: number, ability: number) => ({
    instanceId,
    grpId: instanceId,
    controllerSeatId: 1,
    uniqueAbilities: [{ id: instanceId + 100, grpId: ability }],
  })
  const state = applyGsm(initial(), {
    gameObjects: [creature(101, 400001), creature(102, 400002)],
    persistentAnnotations: [
      {
        id: 20,
        type: [9, 51],
        affectedIds: [101],
        details: [{ key: 'grpid', valueInt32: [400001] }],
      },
      {
        id: 21,
        type: [9, 51],
        affectedIds: [102],
        details: [{ key: 'grpid', valueInt32: [400002] }],
      },
    ],
  })
  const meta = new Map<number, CardMeta>([
    [
      301,
      {
        grpId: 301,
        name: 'Stonecoil Serpent',
        abilities: { 400001: { keyword: 'Protection', text: 'Protection from multicolored' } },
      },
    ],
    [
      302,
      {
        grpId: 302,
        name: 'Gods Willing',
        abilities: { 400002: { keyword: 'Protection', text: 'Protection from white' } },
      },
    ],
  ])
  const [first, second] = buildBoardProjection(state, meta, false).battlefield
  expect(first?.mechanicHelp?.map((help) => help.description)).toEqual([
    'Protection from multicolored',
  ])
  expect(second?.mechanicHelp?.map((help) => help.description)).toEqual(['Protection from white'])
})

test('projects Class level and solved Case state', () => {
  const state = applyGsm(initial(), {
    persistentAnnotations: [
      {
        id: 10,
        type: [88],
        affectedIds: [101],
        details: [{ key: 'Level', valueInt32: [2] }],
      },
      {
        id: 11,
        type: [45],
        affectedIds: [101],
        details: [{ key: 'DesignationType', valueInt32: [15] }],
      },
    ],
  })

  expect(project(state).battlefield[0]).toMatchObject({ classLevel: 2, solved: true })
})

test('full replacement clears omitted permanent state and does not decorate other zones', () => {
  const first = initial()
  const replaced = applyGsm(first, {
    type: GameStateType.Full,
    players: [...first.tables.players.values()],
    zones: [...first.tables.zones.values()],
    gameObjects: [...first.tables.objects.values()],
  })
  expect(project(replaced).battlefield[0]?.counters).toEqual([])
  expect(project(replaced).opponentBattlefield[0]?.attachedTo).toBeUndefined()
  const moved = applyGsm(first, {
    zones: [
      { zoneId: 30, type: ZoneType.Battlefield, objectInstanceIds: [102] },
      { zoneId: 31, type: 5, ownerSeatId: 1, objectInstanceIds: [101] },
    ],
  })
  expect(project(moved).graveyard[0]?.counters).toBeUndefined()
})

test('unknown counter types remain visible', () => {
  const board = project(
    applyGsm(initial(), {
      persistentAnnotations: [counter(2, 9999, 1)],
    }),
  )
  expect(board.battlefield[0]?.counters).toContainEqual({
    type: 9999,
    name: 'Counter 9999',
    count: 1,
  })
})

test('Room designation rows decorate the ordered doors', () => {
  const state = applyGsm(initial(), {
    persistentAnnotations: [
      {
        id: 10,
        type: [45],
        affectorId: 101,
        affectedIds: [101],
        details: [{ key: 'DesignationType', valueInt32: [19] }],
      },
    ],
  })
  const meta = new Map([
    [
      101,
      {
        grpId: 101,
        name: 'Surgical Suite and Hospital Room',
        types: 'Enchantment',
        subtypes: 'Room',
        linkedFaceGrpIds: [201, 202],
      },
    ],
    [201, { grpId: 201, name: 'Surgical Suite', manaCost: '{1}{W}' }],
    [202, { grpId: 202, name: 'Hospital Room', manaCost: '{3}{W}' }],
  ])

  expect(buildBoardProjection(state, meta, false).battlefield[0]?.roomDoors).toEqual([
    { grpId: 201, name: 'Surgical Suite', manaCost: '{1}{W}', unlocked: true },
    { grpId: 202, name: 'Hospital Room', manaCost: '{3}{W}', unlocked: false },
  ])
  const retired = applyGsm(state, { diffDeletedPersistentAnnotationIds: [10] })
  expect(
    buildBoardProjection(retired, meta, false).battlefield[0]?.roomDoors?.map(
      (door) => door.unlocked,
    ),
  ).toEqual([false, false])

  const right = applyGsm(retired, {
    persistentAnnotations: [
      {
        id: 11,
        type: [45],
        affectorId: 101,
        affectedIds: [101],
        details: [{ key: 'DesignationType', valueInt32: [20] }],
      },
    ],
  })
  expect(buildBoardProjection(right, meta, false).battlefield[0]?.roomDoors).toEqual([
    { grpId: 201, name: 'Surgical Suite', manaCost: '{1}{W}', unlocked: false },
    { grpId: 202, name: 'Hospital Room', manaCost: '{3}{W}', unlocked: true },
  ])
})

test('a Room half links to its sibling but has no doors of its own', () => {
  const meta = new Map([
    [
      101,
      {
        grpId: 101,
        name: 'Surgical Suite',
        types: 'Enchantment',
        subtypes: 'Room',
        linkedFaceGrpIds: [202],
      },
    ],
    [
      202,
      {
        grpId: 202,
        name: 'Hospital Room',
        types: 'Enchantment',
        subtypes: 'Room',
        linkedFaceGrpIds: [101],
      },
    ],
  ])
  const card = buildBoardProjection(initial(), meta, false).battlefield[0]
  expect(card?.linkedFaces?.map((face) => face.name)).toEqual(['Hospital Room'])
  expect(card?.roomDoors).toBeUndefined()
})

test('the hidden face of an own face-down permanent carries its counters and granted keywords', () => {
  const state = applyGsm(initial(), {
    gameObjects: [
      {
        instanceId: 101,
        grpId: 101,
        controllerSeatId: 1,
        isFacedown: true,
        visibility: 2,
        viewers: [1],
        cardTypes: [2],
        power: { value: 2 },
        toughness: { value: 2 },
      },
    ],
    persistentAnnotations: [
      { id: 10, type: [9], affectedIds: [101], details: [{ key: 'grpid', valueInt32: [8] }] },
    ],
  })
  const meta = new Map([[101, { grpId: 101, name: 'Hidden Ninja', types: 'Creature' }]])

  const card = buildBoardProjection(state, meta, false).battlefield[0]
  expect(card?.hiddenFace).toMatchObject({
    name: 'Hidden Ninja',
    grantedKeywords: ['Flying'],
    counters: [
      { type: 1, name: '+1/+1', count: 3 },
      { type: 172, name: 'Stun', count: 2 },
    ],
  })
})

test('an ability an effect gives a permanent shows its text and source while the permanent has it', () => {
  const source = { instanceId: 103, zoneId: 40, grpId: 103, visibility: Visibility.Public }
  const holder = { instanceId: 101, grpId: 101, controllerSeatId: 1 }
  const state = applyGsm(initial(), {
    zones: [
      { zoneId: 30, type: ZoneType.Battlefield, objectInstanceIds: [101, 102] },
      { zoneId: 40, type: ZoneType.Exile, objectInstanceIds: [103] },
    ],
    gameObjects: [source, { ...holder, uniqueAbilities: [{ id: 50, grpId: 55 }] }],
    persistentAnnotations: [
      {
        id: 30,
        type: [9],
        affectorId: 101,
        affectedIds: [101],
        details: [
          { key: 'grpid', valueInt32: [55] },
          { key: 'UniqueAbilityId', valueInt32: [50] },
          { key: 'originalAbilityObjectZcid', valueInt32: [103] },
        ],
      },
    ],
  })
  const meta = new Map<number, CardMeta>([
    [103, { grpId: 103, titleId: 103, name: 'Gisa', abilities: { 55: { text: 'Draw a card.' } } }],
    [104, { grpId: 104, titleId: 104, name: 'Bears' }],
  ])
  const after = (change: Parameters<typeof applyGsm>[1]) =>
    buildBoardProjection(applyGsm(state, change), meta, false).battlefield[0]?.grantedRules
  const from = (change: Partial<GameObjectInfo>) =>
    after({ gameObjects: [{ ...source, ...change }] })
  const row = (name?: string) => [{ text: 'Draw a card.', from: name }]

  expect(after({})).toEqual(row('Gisa'))
  expect(from({ name: 104 })).toEqual(row('Bears'))
  expect(from({ type: GameObjectType.Emblem, grpId: 2, objectSourceGrpId: 103 })).toEqual(
    row('Gisa emblem'),
  )
  expect(from({ isFacedown: true })).toEqual(row())
  expect(from({ visibility: Visibility.Private })).toEqual(row())
  expect(
    after({
      zones: [
        { zoneId: 30, type: ZoneType.Battlefield, objectInstanceIds: [101, 102, 103] },
        { zoneId: 40, type: ZoneType.Exile, objectInstanceIds: [] },
      ],
      gameObjects: [{ ...source, zoneId: 30, type: GameObjectType.Card, overlayGrpId: 104 }],
      persistentAnnotations: [
        {
          id: 31,
          type: [AnnotationType.CopiedObject, AnnotationType.LayeredEffect],
          affectedIds: [103],
          details: [
            { key: 'LayeredEffectType', valueString: ['CopyObject'] },
            { key: 'effect_id', valueInt32: [7] },
            { key: 'copyFromGrpid', valueInt32: [104] },
          ],
        },
      ],
    }),
  ).toEqual(row('Bears'))

  // A later effect took the ability away, or left only another copy of it, while the row stays.
  expect(after({ gameObjects: [holder] })).toBeUndefined()
  expect(
    after({ gameObjects: [{ ...holder, uniqueAbilities: [{ id: 51, grpId: 55 }] }] }),
  ).toBeUndefined()
  expect(after({ diffDeletedPersistentAnnotationIds: [30] })).toBeUndefined()
})

test('loyalty allowance retires and returns independently of counters and priority', () => {
  const allowance: AnnotationInfo = {
    id: 18,
    type: [97],
    affectorId: 101,
    affectedIds: [101],
    details: [{ key: 'ActivationsRemaining', valueInt32: [2] }],
  }
  const first = applyGsm(initial(), { persistentAnnotations: [allowance] })
  const board = project(first)
  expect(board.battlefield[0]).toMatchObject({
    loyaltyActivationsRemaining: 2,
    playableActivation: false,
  })
  expect(board.opponentBattlefield[0]?.loyaltyActivationsRemaining).toBeUndefined()
  const used = applyGsm(first, { diffDeletedPersistentAnnotationIds: [18] })
  expect(project(used).battlefield[0]?.loyaltyActivationsRemaining).toBeUndefined()
  const next = applyGsm(used, {
    persistentAnnotations: [{ ...allowance, id: 22, affectorId: 102, affectedIds: [102] }],
  })
  expect(project(next).opponentBattlefield[0]?.loyaltyActivationsRemaining).toBe(2)
  const wrong = applyGsm(used, {
    persistentAnnotations: [{ ...allowance, id: 23, affectorId: 102 }],
  })
  expect(project(wrong).battlefield[0]?.loyaltyActivationsRemaining).toBeUndefined()
})

test('a spent ability identifies just its own text and can retire while its source stays', () => {
  const meta = new Map([
    [
      101,
      { grpId: 101, abilities: { 55: { text: 'Draw a card.' }, 56: { text: 'Gain 1 life.' } } },
    ],
  ])
  const row: AnnotationInfo = {
    id: 30,
    type: [82],
    affectorId: 101,
    affectedIds: [101],
    details: [
      { key: 'AbilityGrpId', valueInt32: [56] },
      { key: 'UsesRemaining', valueInt32: [0] },
      { key: 'UniqueAbilityId', valueInt32: [51] },
    ],
  }
  const used = applyGsm(initial(), { persistentAnnotations: [row] })
  const card = buildBoardProjection(used, meta, false).battlefield[0]
  expect(card?.limitedAbilities).toEqual([{ text: 'Gain 1 life.', usesRemaining: 0 }])
  expect(project(used).battlefield[0]?.limitedAbilities).toEqual([])
  const retired = applyGsm(used, { diffDeletedPersistentAnnotationIds: [30] })
  expect(
    buildBoardProjection(retired, meta, false).battlefield[0]?.limitedAbilities,
  ).toBeUndefined()
})

test('Ring bearer follows the controlled permanent and retires on deletion or a seat change', () => {
  const designation: AnnotationInfo = {
    id: 22,
    type: [45],
    affectorId: 1,
    affectedIds: [101],
    details: [{ key: 'DesignationType', valueInt32: [14] }],
  }
  const first = applyGsm(initial(), { persistentAnnotations: [designation] })
  expect(project(first).battlefield[0]?.ringBearer).toBe(true)
  expect(project(first).opponentBattlefield[0]?.ringBearer).toBe(false)
  const gone = applyGsm(first, { diffDeletedPersistentAnnotationIds: [22] })
  expect(project(gone).battlefield[0]?.ringBearer).toBe(false)
  const changed = applyGsm(first, {
    persistentAnnotations: [{ ...designation, affectorId: 2, affectedIds: [102] }],
  })
  expect(project(changed).battlefield[0]?.ringBearer).toBe(false)
  expect(project(changed).opponentBattlefield[0]?.ringBearer).toBe(true)
  for (const invalid of [{ affectorId: 2 }, { affectorId: 0 }, { affectedIds: [101, 102] }]) {
    const wrong = applyGsm(initial(), { persistentAnnotations: [{ ...designation, ...invalid }] })
    expect(project(wrong).battlefield[0]?.ringBearer).toBe(false)
  }
})
