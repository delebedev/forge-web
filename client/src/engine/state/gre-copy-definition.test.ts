import { expect, test } from 'bun:test'
import {
  ActionType,
  AnnotationType,
  GameObjectType,
  GameStateType,
  GREMessageType,
  SelectAction,
  Visibility,
  ZoneType,
  type AnnotationInfo,
  type GameObjectInfo,
} from '../generated/gre'
import { bindingFor, promptHarness } from '../testing/prompt-test-harness'
import { FakeSource } from '../testing/fake-source'
import { fullGameState } from '../testing/gre-test-frames'
import { GameLog } from './game-log'
import { applyGsm, EMPTY_GAME_STATE } from './gre-accumulator'
import { buildBoardProjection } from './gre-projection'
import { legalActionIdentity } from './gre-legal-actions'
import type { CardMeta } from './gre-view-types'

const mirror = {
  instanceId: 101,
  grpId: 201,
  type: GameObjectType.Card,
  zoneId: 28,
  ownerSeatId: 1,
  controllerSeatId: 1,
  visibility: Visibility.Public,
}
const copiedGrpId = 202
const abilityGrpId = 203
const row: AnnotationInfo = {
  id: 11,
  type: [AnnotationType.CopiedObject, AnnotationType.LayeredEffect],
  affectedIds: [mirror.instanceId],
  affectorId: mirror.instanceId,
  details: [
    { key: 'LayeredEffectType', valueString: ['CopyObject'] },
    { key: 'copyFromGrpid', valueInt32: [copiedGrpId] },
    { key: 'effect_id', valueInt32: [7001] },
  ],
}
const artwork = '/pyromancer.webp'
const cards = new Map<number, CardMeta>([
  [mirror.grpId, { grpId: mirror.grpId, name: 'Mirage Mirror', types: 'Artifact' }],
  [
    copiedGrpId,
    {
      grpId: copiedGrpId,
      name: 'Prodigal Pyromancer',
      types: 'Creature — Human Wizard',
      rulesText: '{T}: This creature deals 1 damage to any target.',
      imageUrl: artwork,
      abilities: { [abilityGrpId]: { text: 'This creature deals 1 damage to any target.' } },
    },
  ],
])

function startingBoard() {
  return applyGsm(EMPTY_GAME_STATE, {
    type: GameStateType.Full,
    gameStateId: 1,
    zones: [{ zoneId: mirror.zoneId, type: ZoneType.Battlefield, objectInstanceIds: [101] }],
    gameObjects: [mirror],
  })
}

test('a live copy changes the board and target prompt without changing the offered identities', async () => {
  const live = applyGsm(startingBoard(), {
    gameStateId: 2,
    gameObjects: [{ ...mirror, overlayGrpId: copiedGrpId }],
    persistentAnnotations: [row],
  })
  const board = buildBoardProjection(live, cards, false)
  const displayed = { instanceId: 101, name: 'Prodigal Pyromancer', artwork: { imageUrl: artwork } }
  expect(board.battlefield[0]).toMatchObject({
    ...displayed,
    rulesText: '{T}: This creature deals 1 damage to any target.',
  })
  expect(board.inspectableCards).toContainEqual(expect.objectContaining(displayed))
  expect(live.tables.objects.get(101)?.grpId).toBe(mirror.grpId)
  expect(
    legalActionIdentity({ actionType: ActionType.Activate, instanceId: 101 }, live.tables),
  ).toMatchObject({ instanceId: 101, grpId: mirror.grpId })

  let state = live
  const { owner, sent } = promptHarness({
    tables: () => state.tables,
    cardMeta: () => cards,
    gameStateId: () => state.gameStateId,
  })
  const request = {
    type: GREMessageType.SelectTargetsReq,
    msgId: 10,
    gameStateId: 2,
    selectTargetsReq: {
      sourceId: 101,
      abilityGrpId,
      targets: [
        {
          targetIdx: 1,
          minTargets: 1,
          maxTargets: 1,
          targets: [{ targetInstanceId: 101, legalAction: SelectAction.Select }],
        },
      ],
    },
  }
  owner.applyFamilyRequest(request)
  expect(owner.prompt).toMatchObject({
    kind: 'targets',
    source: { instanceId: 101, name: 'Prodigal Pyromancer' },
    abilityText: expect.stringContaining('deals 1 damage'),
    candidates: [{ targetInstanceId: 101, grpId: mirror.grpId, name: 'Prodigal Pyromancer' }],
  })
  const target = bindingFor(owner, 'targets')
  expect(await target.controls.choose(target.view.candidates[0]!)).toBe(true)
  expect(sent[0]?.payload.selectTargetsResp?.target?.targets).toEqual([
    { targetInstanceId: 101, legalAction: SelectAction.Select },
  ])

  // Retirement is authoritative even if the object has not refreshed its overlay yet.
  state = applyGsm(live, {
    gameStateId: 3,
    annotations: [{ type: [AnnotationType.LayeredEffectDestroyed], affectedIds: [7001] }],
    diffDeletedPersistentAnnotationIds: [11],
  })
  expect(buildBoardProjection(state, cards, false).battlefield[0]?.name).toBe('Mirage Mirror')
  owner.applyFamilyRequest({ ...request, msgId: 11, gameStateId: 3 })
  expect(owner.prompt).toMatchObject({
    source: { instanceId: 101, name: 'Mirage Mirror' },
    candidates: [{ targetInstanceId: 101, grpId: mirror.grpId, name: 'Mirage Mirror' }],
  })
})

test('a visible copy fetches and publishes its missing metadata, without fetching concealed overlays', async () => {
  Object.defineProperty(globalThis, 'location', {
    configurable: true,
    value: new URL('http://localhost'),
  })
  const { offlineGreStore } = await import('../testing/offline-match')
  const store = offlineGreStore()
  const source = new FakeSource()
  const requested = Promise.withResolvers<number[]>()
  const result = Promise.withResolvers<Map<number, CardMeta>>()
  store.connectSource(source, {
    matchId: 'copy-metadata',
    gameType: 'constructed',
    fetchCardMeta: (ids) => {
      requested.resolve(ids)
      return result.promise
    },
  })
  store.seedCardMeta(new Map([[mirror.grpId, cards.get(mirror.grpId)!]]))
  try {
    source.sink!.onBatch({
      byteLength: 0,
      messages: [
        fullGameState(1, {
          zones: [
            { zoneId: mirror.zoneId, type: ZoneType.Battlefield, objectInstanceIds: [101, 102] },
          ],
          gameObjects: [
            { ...mirror, overlayGrpId: copiedGrpId },
            { ...mirror, instanceId: 102, overlayGrpId: 999, isFacedown: true },
          ],
          persistentAnnotations: [
            row,
            {
              ...row,
              id: 12,
              affectedIds: [102],
              details: row.details!.map((detail) =>
                detail.key === 'copyFromGrpid' ? { ...detail, valueInt32: [999] } : detail,
              ),
            },
          ],
        }),
      ],
    })
    expect(store.snapshot().battlefield[0]).toMatchObject({
      instanceId: 101,
      name: 'Card',
      detailsPending: true,
    })
    expect(await requested.promise).toEqual([copiedGrpId])
    const published = Promise.withResolvers<void>()
    const unsubscribe = store.subscribe(() => {
      if (store.snapshot().battlefield[0]?.name === 'Prodigal Pyromancer') {
        published.resolve()
      }
    })
    try {
      result.resolve(new Map([[copiedGrpId, cards.get(copiedGrpId)!]]))
      await published.promise
      expect(store.snapshot().battlefield[0]?.artwork?.imageUrl).toBe(artwork)
      expect(store.snapshot().battlefield[1]?.faceDown).toBe(true)
    } finally {
      unsubscribe()
    }
  } finally {
    store.disconnect()
  }
})

test('only a matching visible copy layer can override the legacy grpId', () => {
  for (const [object, rows, expected] of [
    [{ ...mirror, grpId: copiedGrpId }, [], 'Prodigal Pyromancer'],
    [{ ...mirror, overlayGrpId: copiedGrpId }, [], 'Mirage Mirror'],
    [mirror, [row], 'Mirage Mirror'],
    [{ ...mirror, overlayGrpId: 901 }, [row], 'Mirage Mirror'],
    [{ ...mirror, overlayGrpId: copiedGrpId, isFacedown: true }, [row], 'Mirage Mirror'],
    [
      { ...mirror, overlayGrpId: copiedGrpId, visibility: Visibility.Private },
      [row],
      'Mirage Mirror',
    ],
    [{ ...mirror, overlayGrpId: copiedGrpId }, [{ ...row, excludedSeatIds: [1] }], 'Mirage Mirror'],
  ] satisfies [GameObjectInfo, AnnotationInfo[], string][]) {
    const frame = applyGsm(startingBoard(), {
      gameStateId: 2,
      gameObjects: [object],
      persistentAnnotations: rows,
    })
    expect(buildBoardProjection(frame, cards, false).battlefield[0]?.name).toBe(expected)
  }
})

test('stack and damage labels credit the copied definition at the event', () => {
  const before = startingBoard()
  const live = applyGsm(before, {
    gameStateId: 2,
    players: [{ systemSeatNumber: 1 }, { systemSeatNumber: 2 }],
    zones: [{ zoneId: 27, type: ZoneType.Stack, objectInstanceIds: [301] }],
    gameObjects: [
      { ...mirror, overlayGrpId: copiedGrpId },
      { instanceId: 301, grpId: 302, type: GameObjectType.Ability, zoneId: 27 },
    ],
    persistentAnnotations: [
      row,
      { id: 12, type: [AnnotationType.TriggeringObject], affectorId: 301, affectedIds: [101] },
    ],
    annotations: [
      {
        type: [AnnotationType.DamageDealt],
        affectorId: 101,
        affectedIds: [2],
        details: [{ key: 'damage', valueInt32: [1] }],
      },
    ],
  })
  const log = new GameLog()
  log.append(before, live, false)
  expect({
    triggeredBy: buildBoardProjection(live, cards, false).stack[0]?.triggeredBy,
    damage: log.snapshot(cards)[0]?.text,
  }).toEqual({
    triggeredBy: [{ instanceId: 101, name: 'Prodigal Pyromancer' }],
    damage: 'Prodigal Pyromancer deals 1 damage to opponent.',
  })
  const ended = applyGsm(live, { gameStateId: 3, diffDeletedPersistentAnnotationIds: [row.id!] })
  log.append(live, ended, false)
  expect(buildBoardProjection(live, cards, false, ended).stack[0]?.triggeredBy).toBeUndefined()
  expect(buildBoardProjection(ended, cards, false).stack[0]?.triggeredBy).toEqual([
    { instanceId: 101, name: 'Mirage Mirror' },
  ])
  expect(log.snapshot(cards)[0]?.text).toBe('Prodigal Pyromancer deals 1 damage to opponent.')
})

test('a lethal trade names the copy in both hits and the original in the death line', () => {
  const bear = { ...mirror, instanceId: 102, grpId: 204, ownerSeatId: 2, controllerSeatId: 2 }
  const live = applyGsm(startingBoard(), {
    gameStateId: 2,
    zones: [{ zoneId: mirror.zoneId, type: ZoneType.Battlefield, objectInstanceIds: [101, 102] }],
    gameObjects: [{ ...mirror, overlayGrpId: copiedGrpId }, bear],
    persistentAnnotations: [row],
  })
  const hit = (from: number, to: number): AnnotationInfo => ({
    type: [AnnotationType.DamageDealt],
    affectorId: from,
    affectedIds: [to],
    details: [{ key: 'damage', valueInt32: [2] }],
  })
  const trade = applyGsm(live, {
    gameStateId: 3,
    zones: [
      { zoneId: mirror.zoneId, type: ZoneType.Battlefield },
      { zoneId: 29, type: ZoneType.Graveyard, ownerSeatId: 1, objectInstanceIds: [103] },
      { zoneId: 30, type: ZoneType.Graveyard, ownerSeatId: 2, objectInstanceIds: [104] },
      { zoneId: 31, type: ZoneType.Limbo, objectInstanceIds: [101, 102] },
    ],
    gameObjects: [
      { ...mirror, zoneId: 31 },
      { ...bear, zoneId: 31 },
      { ...mirror, instanceId: 103, zoneId: 29 },
      { ...bear, instanceId: 104, zoneId: 30 },
    ],
    diffDeletedPersistentAnnotationIds: [row.id!],
    annotations: [
      hit(101, 102),
      hit(102, 101),
      ...([103, 104] as const).flatMap((id, i) => [
        {
          type: [AnnotationType.ObjectIdChanged],
          details: [
            { key: 'orig_id', valueInt32: [101 + i] },
            { key: 'new_id', valueInt32: [id] },
          ],
        },
        {
          type: [AnnotationType.ZoneTransfer],
          affectedIds: [id],
          details: [
            { key: 'zone_src', valueInt32: [mirror.zoneId] },
            { key: 'zone_dest', valueInt32: [29 + i] },
            { key: 'category', valueString: ['SBA_Damage'] },
          ],
        },
      ]),
      { type: [AnnotationType.LayeredEffectDestroyed], affectedIds: [7001] },
    ],
  })
  const damageLog = (state: ReturnType<typeof applyGsm>) => {
    const log = new GameLog()
    log.append(live, state, false)
    return log
      .snapshot(
        new Map([
          ...cards,
          [copiedGrpId, { grpId: copiedGrpId, name: 'Grizzly Bears' }],
          [bear.grpId, { grpId: bear.grpId, name: 'Runeclaw Bear' }],
        ]),
      )
      .map((entry) => entry.text)
  }
  expect(damageLog(trade)).toEqual([
    'Grizzly Bears deals 2 damage to Runeclaw Bear.',
    'Runeclaw Bear deals 2 damage to Grizzly Bears.',
    'Mirage Mirror dies after damage.',
    'Runeclaw Bear dies after damage.',
  ])
  const expired = applyGsm(live, {
    gameStateId: 3,
    gameObjects: [mirror],
    diffDeletedPersistentAnnotationIds: [row.id!],
    annotations: [hit(102, 101)],
  })
  expect(damageLog(expired)).toEqual(['Runeclaw Bear deals 2 damage to Mirage Mirror.'])
})
