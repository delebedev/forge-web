import { expect, test } from 'bun:test'
import { nonHandActionEntries } from '@features/match/board/non-hand-actions'
import { applyActions, applyGsm, EMPTY_GAME_STATE } from './gre-accumulator'
import { buildBoardProjection } from './gre-projection'
import {
  ActionType,
  AnnotationType as A,
  GameStateType,
  GameObjectType as O,
  Visibility,
  ZoneType,
  type AnnotationInfo,
} from '../generated/gre'

const meta = new Map([
  [501, { grpId: 501, name: 'Banishing Light' }],
  [502, { grpId: 502, name: 'Grizzly Bears' }],
  [503, { grpId: 503, name: 'Soul Warden' }],
])
const detail = (key: string, n: number) => ({ key, valueInt32: [n] })
const link = {
  id: 10,
  type: [A.DisplayCardUnderCard],
  affectorId: 101,
  affectedIds: [102],
  details: [detail('TemporaryZoneTransfer', 1)],
}
const trigger = { id: 11, type: [A.TriggeringObject], affectorId: 104, affectedIds: [101] }
const permission = {
  id: 12,
  type: [A.Qualification],
  affectedIds: [102],
  details: [detail('QualificationType', 47), detail('SourceParent', 101)],
}
const initial = (persistentAnnotations: AnnotationInfo[]) =>
  applyGsm(EMPTY_GAME_STATE, {
    type: GameStateType.Full,
    gameStateId: 1,
    players: [{ systemSeatNumber: 1 }, { systemSeatNumber: 2 }],
    zones: [
      { zoneId: 28, type: ZoneType.Battlefield, objectInstanceIds: [101, 103] },
      { zoneId: 29, type: ZoneType.Exile, objectInstanceIds: [102] },
      { zoneId: 30, type: ZoneType.Stack, objectInstanceIds: [104] },
    ],
    gameObjects: [
      {
        instanceId: 101,
        grpId: 501,
        type: O.Card,
        zoneId: 28,
        controllerSeatId: 1,
        ownerSeatId: 1,
        visibility: Visibility.Public,
      },
      {
        instanceId: 102,
        grpId: 502,
        type: O.Card,
        zoneId: 29,
        controllerSeatId: 2,
        ownerSeatId: 2,
        visibility: Visibility.Public,
      },
      {
        instanceId: 103,
        grpId: 503,
        type: O.Card,
        zoneId: 28,
        ownerSeatId: 1,
        visibility: Visibility.Public,
      },
      {
        instanceId: 104,
        grpId: 704,
        type: O.Ability,
        parentId: 103,
        zoneId: 30,
        ownerSeatId: 1,
        visibility: Visibility.Public,
      },
    ],
    persistentAnnotations,
  })
const project = (shown: ReturnType<typeof initial>, current = shown, inspection = current) =>
  buildBoardProjection(shown, meta, false, current, [], inspection)

const attachment = (target: number): AnnotationInfo => ({
  id: 14,
  type: [A.Attachment],
  affectorId: 101,
  affectedIds: [target],
})

test('a player attachment follows the live row, including a move to yourself and retirement', () => {
  const before = initial([attachment(2)])
  const after = applyGsm(before, { persistentAnnotations: [attachment(1)] })
  const detached = applyGsm(after, { diffDeletedPersistentAnnotationIds: [14] })
  expect(project(before).battlefield[0]?.attachedTo).toEqual({ kind: 'player', seatId: 2 })
  expect(project(after).battlefield[0]?.attachedTo).toEqual({ kind: 'player', seatId: 1 })
  expect(project(detached).battlefield[0]?.attachedTo).toBeUndefined()
  expect(project(after, detached).battlefield[0]?.attachedTo).toBeUndefined()
})

test('seats take precedence over matching object IDs; missing and off-board targets have no link', () => {
  const state = applyGsm(initial([attachment(2)]), {
    zones: [{ zoneId: 28, type: ZoneType.Battlefield, objectInstanceIds: [101, 103, 2] }],
    gameObjects: [{ instanceId: 2, grpId: 502, controllerSeatId: 1, zoneId: 28 }],
  })
  expect(project(state).battlefield[0]?.attachedTo).toEqual({ kind: 'player', seatId: 2 })
  expect(project(initial([attachment(999)])).battlefield[0]?.attachedTo).toBeUndefined()
  expect(project(initial([attachment(102)])).battlefield[0]?.attachedTo).toBeUndefined()
})

test('returning the attachment to hand clears the link even during a held battlefield frame', () => {
  const before = initial([attachment(2)])
  const returned = applyGsm(before, {
    zones: [
      { zoneId: 28, type: ZoneType.Battlefield, objectInstanceIds: [103] },
      { zoneId: 31, ownerSeatId: 1, type: ZoneType.Hand, objectInstanceIds: [101] },
    ],
    gameObjects: [{ instanceId: 101, grpId: 501, ownerSeatId: 1, zoneId: 31 }],
  })
  expect(project(before, returned).battlefield[0]?.attachedTo).toBeUndefined()
  expect(project(returned).hand[0]!.instanceId).toBe(101)
  expect(project(returned).hand[0]!.attachedTo).toBeUndefined()
})

test('an Aura stays on its displayed host until the removal reaches the board', () => {
  const before = initial([attachment(103)])
  const after = applyGsm(before, {
    diffDeletedPersistentAnnotationIds: [14],
    zones: [
      { zoneId: 28, type: ZoneType.Battlefield, objectInstanceIds: [101] },
      { zoneId: 31, type: ZoneType.Graveyard, objectInstanceIds: [103] },
    ],
  })
  expect(project(before, after).battlefield[0]?.attachedTo).toEqual({
    kind: 'permanent',
    instanceId: 103,
  })
  expect(project(after).battlefield[0]?.attachedTo).toBeUndefined()
})

const death = { ...trigger, details: [detail('source_zone', 28)] }
const movedCause = (
  row = death,
  exclusions: Partial<AnnotationInfo> = {},
  before = initial([]),
  zone = 31,
) => {
  const successor = 110
  return applyGsm(before, {
    gameStateId: 2,
    zones: [
      { zoneId: 28, type: ZoneType.Battlefield, objectInstanceIds: [103] },
      { zoneId: 31, type: ZoneType.Graveyard, objectInstanceIds: zone === 31 ? [successor] : [] },
      {
        zoneId: 29,
        type: ZoneType.Exile,
        objectInstanceIds: zone === 29 ? [102, successor] : [102],
      },
      { zoneId: 32, type: ZoneType.Limbo, objectInstanceIds: [101] },
    ],
    gameObjects: [
      { ...before.tables.objects.get(101)!, zoneId: 32 },
      { ...before.tables.objects.get(101)!, instanceId: successor, zoneId: zone },
    ],
    annotations: [
      {
        ...exclusions,
        type: [A.ObjectIdChanged],
        details: [detail('orig_id', 101), detail('new_id', successor)],
      },
    ],
    persistentAnnotations: before.persistentAnnotations.size ? [] : [row],
  })
}

test('a waiting trigger keeps its cause when that permanent later leaves', () => {
  for (const zone of [29, 31]) {
    const shown = movedCause(death, {}, initial([death]), zone)
    expect(project(shown).stack[0]?.triggeredBy).toEqual([
      { instanceId: 101, name: 'Banishing Light' },
    ])
  }
})

test('a dies trigger follows its public graveyard cause across later diffs', () => {
  const moved = movedCause()
  const later = applyGsm(moved, { gameStateId: 3 })
  for (const shown of [moved, later]) {
    const item = project(shown, later).stack[0]
    expect(item?.triggeredBy).toEqual([{ instanceId: 110, name: 'Banishing Light' }])
    expect(item?.sourceCard?.instanceId).toBe(103)
  }
})

test('an explicit successor takes precedence over a derived cause', () => {
  const moved = movedCause({ ...death, details: [...death.details, detail('NEW_OBJECT_ID', 102)] })
  expect(project(moved).stack[0]?.triggeredBy).toEqual([{ instanceId: 102, name: 'Grizzly Bears' }])
})

test('excluded identity changes cannot connect a dies trigger to a public card', () => {
  for (const exclusions of [{ excludedSeatIds: [1] }, { temporarilyExcludedSeatIds: [1] }]) {
    const shown = movedCause(death, exclusions)
    expect(project(shown).stack[0]?.triggeredBy).toBeUndefined()
  }
})

test('a held dies trigger cannot name a successor hidden on the current board', () => {
  const shown = movedCause()
  const latest = applyGsm(shown, {
    gameStateId: 3,
    gameObjects: [
      { ...shown.tables.objects.get(110)!, visibility: Visibility.Private, viewers: [2] },
    ],
  })
  expect(project(shown, shown, latest).stack[0]?.triggeredBy).toBeUndefined()
  expect(project(latest, shown).stack[0]?.triggeredBy).toBeUndefined()
})

test('a vanished token has no visible cause endpoint', () => {
  const shown = movedCause()
  const vanished = applyGsm(shown, {
    gameStateId: 3,
    gameObjects: [{ ...shown.tables.objects.get(101)!, type: O.Token }],
    diffDeletedInstanceIds: [110],
    zones: [{ zoneId: 31, type: ZoneType.Graveyard, objectInstanceIds: [] }],
  })
  expect(project(vanished).stack[0]?.triggeredBy).toBeUndefined()
})

test('a Full frame discards the old cause lineage', () => {
  const shown = movedCause()
  const replacement = applyGsm(shown, {
    type: GameStateType.Full,
    gameStateId: 3,
    zones: [...shown.tables.zones.values()],
    gameObjects: [...shown.tables.objects.values()],
    persistentAnnotations: [death],
  })
  expect(project(replacement).stack[0]?.triggeredBy).toBeUndefined()
})

test('the trigger event, ability source and chosen targets are distinct', () => {
  const board = project(initial([trigger]))
  expect(board.stack[0]?.triggeredBy).toEqual([{ instanceId: 101, name: 'Banishing Light' }])
  expect(board.stack[0]?.sourceCard?.name).toBe('Soul Warden')
  expect(board.targetArrows).toEqual([])
})
test('a stack ability retains distinct event objects alongside its damage estimate until retirement', () => {
  const start = initial([
    { ...trigger, affectedIds: [101, 103] },
    {
      id: 13,
      type: [A.PredictedDirectDamage],
      affectorId: 104,
      affectedIds: [104],
      details: [detail('value', 0)],
    },
  ])
  expect(project(start).stack[0]).toMatchObject({
    triggeredBy: [
      { instanceId: 101, name: 'Banishing Light' },
      { instanceId: 103, name: 'Soul Warden' },
    ],
    predictedDamage: 0,
  })
  const after = project(
    applyGsm(start, { gameStateId: 2, diffDeletedPersistentAnnotationIds: [11, 13] }),
  )
  expect(after.stack[0]?.triggeredBy).toBeUndefined()
  expect(after.stack[0]?.predictedDamage).toBeUndefined()
})
test('exile link and permission live independently and grant no action', () => {
  const start = initial([link, permission])
  expect(project(start).opponentExile[0]?.exileLinks).toEqual([
    { kind: 'linked', name: 'Banishing Light', temporary: true },
    { kind: 'permission', name: 'Banishing Light' },
  ])
  expect(project(start).legalActions).toEqual([])
  const expired = applyGsm(start, { gameStateId: 2, diffDeletedPersistentAnnotationIds: [12] })
  expect(project(expired).opponentExile[0]?.exileLinks).toHaveLength(1)
  expect(project(start, expired).opponentExile[0]?.exileLinks?.map((link) => link.kind)).toEqual([
    'linked',
  ])
  const moved = applyGsm(start, {
    gameStateId: 2,
    zones: [
      { zoneId: 29, type: ZoneType.Exile, objectInstanceIds: [] },
      { zoneId: 31, type: ZoneType.Graveyard, ownerSeatId: 2, objectInstanceIds: [102] },
    ],
  })
  expect(
    project(start, moved).opponentExile[0]?.exileLinks?.some((link) => link.kind === 'permission'),
  ).not.toBe(true)
  const removed = applyGsm(expired, { gameStateId: 3, diffDeletedPersistentAnnotationIds: [10] })
  expect(project(removed).opponentExile[0]?.exileLinks).toBeUndefined()
})

test('a permanent carries the card it holds in exile until the link or the exile ends', () => {
  const start = initial([link])
  const [light, warden] = project(start).battlefield
  expect(light?.exiledCards).toMatchObject([
    {
      instanceId: 102,
      name: 'Grizzly Bears',
      exileLinks: [{ kind: 'linked', name: 'Banishing Light', temporary: true }],
    },
  ])
  expect(warden).not.toHaveProperty('exiledCards')
  const unlinked = applyGsm(start, { gameStateId: 2, diffDeletedPersistentAnnotationIds: [10] })
  expect(project(unlinked).battlefield[0]).not.toHaveProperty('exiledCards')
  const returned = applyGsm(start, {
    gameStateId: 2,
    zones: [
      { zoneId: 28, type: ZoneType.Battlefield, objectInstanceIds: [101, 103, 102] },
      { zoneId: 29, type: ZoneType.Exile, objectInstanceIds: [] },
    ],
  })
  expect(project(returned).battlefield[0]).not.toHaveProperty('exiledCards')
})

test('a permanent does not hold a card it exiled for good', () => {
  const board = project(initial([{ ...link, details: [] }]))
  expect(board.battlefield[0]).not.toHaveProperty('exiledCards')
  expect(board.opponentExile[0]?.exileLinks).toMatchObject([{ kind: 'linked' }])
})

test('a held card offered for play is not under its permanent, a pending submit included', () => {
  const offered = applyActions(initial([link]), {
    actionsAvailableReq: {
      actions: [{ actionType: ActionType.Cast, instanceId: 102, grpId: 502 }],
    },
  })
  for (const actionsInFlight of [false, true]) {
    const board = buildBoardProjection(offered, meta, actionsInFlight)
    const beside = nonHandActionEntries(board)
    expect(beside.map((e) => [e.card.name, e.actions.length])).toEqual([
      ['Grizzly Bears', actionsInFlight ? 0 : 1],
    ])
    expect(board.battlefield[0]).not.toHaveProperty('exiledCards')
  }
})

test('held cards keep one order, and a face-down one is held without its identity', () => {
  const start = applyGsm(initial([{ ...link, affectedIds: [105, 102] }]), {
    gameStateId: 2,
    zones: [{ zoneId: 29, type: ZoneType.Exile, objectInstanceIds: [105, 102] }],
    gameObjects: [
      {
        instanceId: 105,
        type: O.Card,
        zoneId: 29,
        ownerSeatId: 2,
        isFacedown: true,
        visibility: Visibility.Public,
      },
    ],
  })
  const held = project(start).battlefield[0]?.exiledCards
  expect(held?.map((card) => card.instanceId)).toEqual([102, 105])
  expect(held?.[1]).toMatchObject({ faceDown: true, grpId: 0 })
  expect(held?.[1]?.hiddenFace).toBeUndefined()
})

test('a triggering ability keeps its stack identity when only its parent has a printed face', () => {
  const shown = applyGsm(initial([]), {
    gameStateId: 2,
    zones: [{ zoneId: 30, type: ZoneType.Stack, objectInstanceIds: [105, 104] }],
    gameObjects: [
      {
        instanceId: 105,
        grpId: 705,
        type: O.Ability,
        parentId: 101,
        zoneId: 30,
        ownerSeatId: 1,
        visibility: Visibility.Public,
      },
    ],
    persistentAnnotations: [{ ...trigger, affectedIds: [105] }],
  })
  const cause = (current = shown) =>
    project(shown, current).stack.find((item) => item.instanceId === 104)?.triggeredBy
  expect(cause()).toEqual([{ instanceId: 105, name: 'Banishing Light ability' }])
  expect(cause(applyGsm(shown, { gameStateId: 3, diffDeletedInstanceIds: [101] }))).toEqual([
    { instanceId: 105, name: 'Ability' },
  ])
})
test('a full snapshot replaces relationships, and an unmarked link promises no return', () => {
  const start = initial([trigger, link])
  const next = initial([{ ...link, details: [] }])
  const shown = applyGsm(start, {
    type: GameStateType.Full,
    gameStateId: 2,
    gameObjects: [...next.tables.objects.values()],
    zones: [...next.tables.zones.values()],
    players: [{ systemSeatNumber: 1 }, { systemSeatNumber: 2 }],
    persistentAnnotations: [...next.persistentAnnotations.values()],
  })
  expect(project(shown).stack[0]?.triggeredBy).toBeUndefined()
  expect(project(shown).opponentExile[0]?.exileLinks).toEqual([
    { kind: 'linked', name: 'Banishing Light', temporary: false },
  ])
})
test('links cannot reveal a private or face-down cause even under a delayed presentation', () => {
  const start = initial([trigger, link, permission])
  for (const changes of [{ visibility: Visibility.Private, viewers: [2] }, { isFacedown: true }]) {
    const current = applyGsm(start, {
      gameStateId: 2,
      gameObjects: [{ ...start.tables.objects.get(101)!, ...changes }],
    })
    const board = project(start, current)
    expect(board.stack[0]?.triggeredBy).toBeUndefined()
    expect(board.opponentExile[0]?.exileLinks).toEqual([{ kind: 'permission', name: undefined }])
  }
})
test('an excluded, disabled or unrelated row cannot add a relationship', () => {
  const board = project(
    initial([
      { ...trigger, excludedSeatIds: [1] },
      { ...link, details: [detail('Disable', 1)] },
      { ...permission, details: [detail('QualificationType', 40)] },
    ]),
  )
  expect(board.stack[0]?.triggeredBy).toBeUndefined()
  expect(board.opponentExile[0]?.exileLinks).toBeUndefined()
})

test('a matching printing cannot stand in for a hidden grantor', () => {
  const row = {
    ...permission,
    affectorId: 101,
    details: [...permission.details, detail('parent_grpid', 501)],
  }
  const start = initial([row])
  const other = applyGsm(start, {
    gameStateId: 2,
    gameObjects: [
      { ...start.tables.objects.get(101)!, visibility: Visibility.Private, viewers: [2] },
      { ...start.tables.objects.get(103)!, grpId: 501 },
    ],
  })
  expect(project(other).opponentExile[0]?.exileLinks).toEqual([
    { kind: 'permission', name: undefined },
  ])
  for (const extra of [[detail('parent_grpid', 501)], [detail('SourceParent', 0)]]) {
    const board = initial([{ ...permission, details: [detail('QualificationType', 47), ...extra] }])
    expect(project(board).opponentExile[0]?.exileLinks?.[0]?.name).toBeUndefined()
  }
  const exact = initial([
    { ...permission, affectorId: 101, details: [detail('QualificationType', 47)] },
  ])
  expect(project(exact).opponentExile[0]?.exileLinks?.[0]?.name).toBe('Banishing Light')
})

test('a prepared spell stays in view until it is cast, castable or not', () => {
  const prepared = {
    id: 13,
    type: [A.Designation],
    affectorId: 101,
    affectedIds: [101],
    details: [detail('PreparedCopyZcid', 105), detail('DesignationType', 24)],
  }
  const base = initial([prepared])
  const ready = applyGsm(base, {
    type: GameStateType.Diff,
    gameStateId: 2,
    zones: [{ zoneId: 29, type: ZoneType.Exile, objectInstanceIds: [105, 102] }],
    gameObjects: [
      {
        instanceId: 105,
        grpId: 502,
        type: O.Card,
        zoneId: 29,
        parentId: 101,
        controllerSeatId: 1,
        ownerSeatId: 1,
        visibility: Visibility.Public,
      },
    ],
  })
  const cast = { actionType: ActionType.Cast, instanceId: 105, grpId: 502 }
  const offered = applyActions(ready, { actionsAvailableReq: { actions: [cast] } })
  const elsewhere = applyActions(ready, {
    actionsAvailableReq: { actions: [], inactiveActions: [cast] },
  })
  for (const board of [
    project(offered),
    // A submission in flight, another spell on the stack or too little mana offers nothing.
    buildBoardProjection(offered, meta, true),
    project(elsewhere),
    project(ready),
  ]) {
    expect(nonHandActionEntries(board).map((e) => [e.card.name, e.zone])).toEqual([
      ['Grizzly Bears', 'Exile'],
    ])
    expect(board.preparedSpells[0]?.exileLinks).toEqual([
      { kind: 'prepared', name: 'Banishing Light' },
    ])
    expect(board.battlefield.find((c) => c.instanceId === 101)?.prepared).toEqual({
      spell: 'Grizzly Bears',
    })
  }
  expect(nonHandActionEntries(project(offered))[0]?.actions).toHaveLength(1)

  // A spell without a known name still leaves its creature marked.
  const nameless = buildBoardProjection(ready, new Map([[501, meta.get(501)!]]), false)
  expect(nameless.battlefield.find((c) => c.instanceId === 101)?.prepared).toEqual({})

  // The copy keeps its seats when the creature changes controller.
  const stolen = applyGsm(ready, {
    type: GameStateType.Diff,
    gameStateId: 3,
    gameObjects: [{ ...ready.tables.objects.get(101)!, controllerSeatId: 2 }],
  })
  expect(project(stolen).preparedSpells).toEqual([])
  expect(project({ ...stolen, viewerSeatId: 2 }).preparedSpells).toHaveLength(1)

  const spent = applyGsm(ready, {
    type: GameStateType.Diff,
    gameStateId: 3,
    diffDeletedPersistentAnnotationIds: [13],
  })
  expect(project(spent).preparedSpells).toEqual([])
  expect(project(spent).battlefield.find((c) => c.instanceId === 101)?.prepared).toBeUndefined()
})
