import { expect, test } from 'bun:test'
import { applyGsm, EMPTY_GAME_STATE } from './gre-accumulator'
import { buildBoardProjection } from './gre-projection'
import type { CardMeta } from './gre-view-types'
import { grantedKeywordRow } from '../testing/granted-keyword-row'
import { GameStateType, ZoneType, type AnnotationInfo } from '../generated/gre'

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
  expect(board.opponentBattlefield[0]?.attachedTo).toBe(101)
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
        name: 'Surgical Suite // Hospital Room',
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
})

test('Room doors follow the expanded face order when metadata links through a parent', () => {
  const state = applyGsm(initial(), {
    persistentAnnotations: [
      {
        id: 10,
        type: [45],
        affectorId: 101,
        affectedIds: [101],
        details: [{ key: 'DesignationType', valueInt32: [20] }],
      },
    ],
  })
  const meta = new Map([
    [
      101,
      {
        grpId: 101,
        name: 'Surgical Suite // Hospital Room',
        types: 'Enchantment',
        subtypes: 'Room',
        linkedFaceGrpIds: [200],
      },
    ],
    [
      200,
      {
        grpId: 200,
        name: 'Surgical Suite // Hospital Room',
        linkedFaceGrpIds: [201, 202],
      },
    ],
    [201, { grpId: 201, name: 'Surgical Suite', manaCost: '{1}{W}' }],
    [202, { grpId: 202, name: 'Hospital Room', manaCost: '{3}{W}' }],
  ])

  expect(buildBoardProjection(state, meta, false).battlefield[0]?.roomDoors).toEqual([
    { grpId: 201, name: 'Surgical Suite', manaCost: '{1}{W}', unlocked: false },
    { grpId: 202, name: 'Hospital Room', manaCost: '{3}{W}', unlocked: true },
  ])
})

test('annotation-only frames publish fresh counter and attachment snapshots', async () => {
  Object.defineProperty(globalThis, 'location', {
    configurable: true,
    value: new URL('http://localhost'),
  })
  const { GreStore } = await import('@engine/runtime/gre-store')
  const { TranscriptFrameSource } = await import('@engine/replay/gre-transcript')
  const first = initial()
  const source = new TranscriptFrameSource({
    version: 1,
    label: 'Permanent state',
    source: 'test',
    viewerSeatId: 1,
    cards: {},
    batches: [
      {
        messages: [
          {
            type: 1,
            gameStateMessage: {
              type: GameStateType.Full,
              gameStateId: 1,
              gameObjects: [...first.tables.objects.values()],
              zones: [...first.tables.zones.values()],
              players: [...first.tables.players.values()],
              persistentAnnotations: [...first.persistentAnnotations.values()],
            },
          },
          {
            type: 1,
            gameStateMessage: {
              type: 2,
              gameStateId: 2,
              persistentAnnotations: [counter(2, 1, 4)],
              diffDeletedPersistentAnnotationIds: [1],
            },
          },
        ],
      },
    ],
  })
  await source.ready()
  const store = new GreStore()
  store.attachSource(source)
  let publications = 0
  const unsubscribe = store.subscribe(() => {
    publications += 1
  })
  source.stepForward()
  const before = store.snapshot()
  const publishedBefore = publications
  source.stepForward()
  const after = store.snapshot()
  expect(publications).toBeGreaterThan(publishedBefore)
  expect(after).not.toBe(before)
  expect(before.battlefield[0]?.counters?.[0]?.count).toBe(3)
  expect(after.battlefield[0]?.counters?.[0]?.count).toBe(4)
  expect(before.opponentBattlefield[0]?.attachedTo).toBe(101)
  expect(after.opponentBattlefield[0]?.attachedTo).toBeUndefined()
  unsubscribe()
  source.stop()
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
