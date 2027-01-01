import { expect, test } from 'bun:test'
import { applyGsm, EMPTY_GAME_STATE } from './gre-accumulator'
import { GameLog, GAME_LOG_LIMIT } from './game-log'
import type { CardMeta } from './gre-view-types'
import {
  ActionType,
  AnnotationType,
  AttackState,
  CardColor,
  GameObjectType,
  PlayerStatus,
  StaticList,
  SubType,
  Visibility,
  ZoneType,
  type AnnotationInfo,
  type GameObjectInfo,
} from '../generated/gre'
import { visibleHandCards } from './gre-zone-queries'
import { buildBoardProjection } from './gre-projection'

const meta = new Map<number, CardMeta>([
  [900, { grpId: 900, name: 'Shock' }],
  [901, { grpId: 901, name: 'Secret card' }],
  [902, { grpId: 902, name: 'Soul Warden' }],
  [903, { grpId: 903, name: 'Impassioned Orator' }],
  [904, { grpId: 904, name: 'Island' }],
])
const initial = applyGsm(EMPTY_GAME_STATE, {
  type: 1,
  gameStateId: 1,
  players: [
    { systemSeatNumber: 1, lifeTotal: 20 },
    { systemSeatNumber: 2, lifeTotal: 20 },
  ],
  gameObjects: [{ instanceId: 100, grpId: 900, visibility: 1 }],
  turnInfo: { turnNumber: 1 },
})
const cast: AnnotationInfo = {
  id: 1,
  type: [73],
  affectorId: 1,
  affectedIds: [100],
  details: [{ key: 'actionType', valueInt32: [1] }],
}

test('explains authoritative cast, damage, resolution, and life changes', () => {
  const log = new GameLog()
  log.append(EMPTY_GAME_STATE, initial, true)
  const castState = applyGsm(initial, { gameStateId: 2, annotations: [cast] })
  log.append(initial, castState, false)
  const resolved = applyGsm(castState, {
    gameStateId: 3,
    players: [{ systemSeatNumber: 2, lifeTotal: 18 }],
    annotations: [
      {
        id: 2,
        type: [3],
        affectorId: 100,
        affectedIds: [2],
        details: [{ key: 'damage', valueInt32: [2] }],
      },
      {
        id: 3,
        type: [1],
        affectedIds: [100],
        details: [{ key: 'category', valueString: ['Resolve'] }],
      },
    ],
  })
  log.append(castState, resolved, false)
  expect(log.snapshot(meta).map((entry) => entry.text)).toEqual([
    'You cast Shock.',
    'Shock deals 2 damage to opponent.',
    'Shock resolves.',
    'Opponent loses 2 life (20 → 18).',
  ])
})

test('never retains hidden or face-down identities even when metadata arrives later', () => {
  const hiddenFields: Array<Pick<GameObjectInfo, 'visibility' | 'viewers' | 'isFacedown'>> = [
    { visibility: 0 },
    { visibility: 2, viewers: [2] },
    { visibility: 1, isFacedown: true },
  ]
  for (const fields of hiddenFields) {
    const log = new GameLog()
    const next = applyGsm(initial, {
      gameStateId: 2,
      gameObjects: [{ instanceId: 100, grpId: 901, ...fields }],
      annotations: [cast],
    })
    log.append(initial, next, false)
    expect(log.snapshot(meta)[0]?.text).toBe('You cast a card.')
  }
  const log = new GameLog()
  const own = applyGsm(initial, {
    gameStateId: 2,
    gameObjects: [{ instanceId: 100, grpId: 900, visibility: 2, viewers: [1] }],
    annotations: [cast],
  })
  log.append(initial, own, false)
  expect(log.snapshot(new Map())[0]?.text).toBe('You cast a card.')
  expect(log.snapshot(meta)[0]?.text).toBe('You cast Shock.')
  expect(log.snapshot(meta, initial.gameStateId)).toEqual([])
})

test('retains history through a recovery snapshot without invented transitions or duplicate frames', () => {
  const log = new GameLog()
  const next = applyGsm(initial, { gameStateId: 2, annotations: [cast, cast] })
  log.append(initial, next, false)
  log.append(initial, next, false)
  const recovery = applyGsm(next, {
    type: 1,
    gameStateId: 3,
    annotations: [cast],
    players: [{ systemSeatNumber: 1, lifeTotal: 1 }],
  })
  log.append(next, recovery, true)
  expect(log.snapshot(meta).map((entry) => entry.text)).toEqual(['You cast Shock.'])
  log.reset()
  log.append(EMPTY_GAME_STATE, initial, true)
  expect(log.snapshot(meta)).toEqual([])
})

test('evicts old events beyond the match-local limit', () => {
  const log = new GameLog()
  for (let id = 2; id <= GAME_LOG_LIMIT + 2; id++) {
    log.append(initial, applyGsm(initial, { gameStateId: id, annotations: [cast] }), false)
  }
  const entries = log.snapshot(meta)
  expect(entries).toHaveLength(GAME_LOG_LIMIT)
  expect(entries[0]?.id).toBe(1)
})

test('recovery to an earlier boundary discards undone events and accepts fresh progress', () => {
  const log = new GameLog()
  const first = applyGsm(initial, { gameStateId: 2, annotations: [cast] })
  const later = applyGsm(first, { gameStateId: 3, annotations: [cast] })
  log.append(initial, first, false)
  log.append(first, later, false)
  log.append(later, first, true)
  expect(log.snapshot(meta)).toHaveLength(1)
  log.append(first, later, false)
  expect(log.snapshot(meta)).toHaveLength(2)
})

test('damage retains an already visible source that retires in the same frame', () => {
  const log = new GameLog()
  const next = applyGsm(initial, {
    gameStateId: 2,
    diffDeletedInstanceIds: [100],
    annotations: [
      {
        type: [3],
        affectorId: 100,
        affectedIds: [2],
        details: [{ key: 'damage', valueInt32: [2] }],
      },
    ],
  })
  log.append(initial, next, false)
  expect(log.snapshot(meta)[0]?.text).toBe('Shock deals 2 damage to opponent.')
  const hidden = applyGsm(initial, {
    gameStateId: 1,
    gameObjects: [{ instanceId: 100, grpId: 901, visibility: 2, viewers: [2] }],
  })
  log.reset()
  log.append(hidden, next, false)
  expect(log.snapshot(meta)[0]?.text).toBe('2 damage to opponent.')
})

test('damage resolves a retired source through the frame identity chain without exposing a hidden replacement', () => {
  const log = new GameLog()
  const annotations: AnnotationInfo[] = [
    {
      type: [13],
      details: [
        { key: 'orig_id', valueInt32: [100] },
        { key: 'new_id', valueInt32: [200] },
      ],
    },
    { type: [3], affectorId: 100, affectedIds: [2], details: [{ key: 'damage', valueInt32: [2] }] },
  ]
  const previous = applyGsm(initial, { gameStateId: 2, diffDeletedInstanceIds: [100] })
  const next = applyGsm(previous, {
    gameStateId: 3,
    gameObjects: [{ instanceId: 200, grpId: 900, visibility: 1 }],
    annotations,
  })
  log.append(previous, next, false)
  expect(log.snapshot(meta)[0]?.text).toBe('Shock deals 2 damage to opponent.')
  log.reset()
  const hidden = applyGsm(next, {
    gameStateId: 4,
    gameObjects: [{ instanceId: 200, grpId: 901, visibility: 2, viewers: [2] }],
    annotations,
  })
  log.append(previous, hidden, false)
  expect(log.snapshot(meta)[0]?.text).toBe('2 damage to opponent.')
})

test('return wording follows the authoritative destination instead of the transfer category', () => {
  for (const category of ['Bounce', 'Return']) {
    for (const [type, expected] of [
      [ZoneType.Hand, 'Shock returns to hand.'],
      [ZoneType.Library, 'Shock returns to the library.'],
      [0, 'Shock returns.'],
    ] as const) {
      const log = new GameLog()
      const next = applyGsm(initial, {
        gameStateId: 2,
        zones: type ? [{ zoneId: 12, type, ownerSeatId: 1 }] : [],
        annotations: [
          {
            type: [1],
            affectedIds: [100],
            details: [
              { key: 'category', valueString: [category] },
              { key: 'zone_dest', valueInt32: [12] },
            ],
          },
        ],
      })
      log.append(initial, next, false)
      expect(log.snapshot(meta)[0]?.text).toBe(expected)
    }
  }
})

test('logs a public card put into a library, but not one put there from a hand', () => {
  for (const [type, expected] of [
    [ZoneType.Battlefield, ['Shock returns to the library.']],
    [ZoneType.Graveyard, ['Shock returns to the library.']],
    [ZoneType.Exile, ['Shock returns to the library.']],
    [ZoneType.Hand, []],
  ] as const) {
    const log = new GameLog()
    const next = applyGsm(initial, {
      gameStateId: 2,
      zones: [
        { zoneId: 11, type, ownerSeatId: 1 },
        { zoneId: 12, type: ZoneType.Library, ownerSeatId: 1 },
      ],
      annotations: [{ ...zoneTransfer(100, 11, 12, 'Put'), affectorId: 300 }],
    })
    log.append(initial, next, false)
    expect(log.snapshot(meta).map((entry) => entry.text)).toEqual([...expected])
  }
})

test('a commander shown in the library while its owner chooses a zone is not logged as moved', () => {
  const log = new GameLog()
  const zones = [
    { zoneId: 11, type: ZoneType.Battlefield, ownerSeatId: 1 },
    { zoneId: 12, type: ZoneType.Library, ownerSeatId: 1 },
  ]
  const annotation = zoneTransfer(100, 11, 12, 'Put')
  const asked = applyGsm(initial, { gameStateId: 2, zones, annotations: [annotation] })
  log.append(initial, asked, false)
  expect(log.snapshot(meta)).toEqual([])

  const moved = applyGsm(initial, {
    gameStateId: 3,
    zones,
    annotations: [{ ...annotation, affectorId: 300 }],
  })
  log.append(initial, moved, false)
  expect(log.snapshot(meta).map((entry) => entry.text)).toEqual(['Shock returns to the library.'])
})

test('includes supported cast and land-play variants while omitting mana and priority actions', () => {
  for (const action of [
    ActionType.Cast,
    ActionType.CastLeft,
    ActionType.CastRight,
    ActionType.CastAdventure,
    ActionType.CastMdfc,
    ActionType.CastPrototype,
    ActionType.CastLeftRoom,
    ActionType.CastRightRoom,
    ActionType.CastOmen,
    ActionType.Play,
    ActionType.PlayMdfc,
  ]) {
    const log = new GameLog()
    const next = applyGsm(initial, {
      gameStateId: 2,
      annotations: [{ ...cast, details: [{ key: 'actionType', valueInt32: [action] }] }],
    })
    log.append(initial, next, false)
    expect(log.snapshot(meta)[0]?.text).toBe(
      action === ActionType.Play || action === ActionType.PlayMdfc
        ? 'You play Shock.'
        : 'You cast Shock.',
    )
  }
  const log = new GameLog()
  const next = applyGsm(initial, {
    gameStateId: 2,
    annotations: [4, 5].map((action) => ({
      ...cast,
      details: [{ key: 'actionType', valueInt32: [action] }],
    })),
  })
  log.append(initial, next, false)
  expect(log.snapshot(meta)).toEqual([])
})

function modifiedLife(id: number, sourceId: number, amount: number): AnnotationInfo {
  return {
    id,
    type: [AnnotationType.ModifiedLife],
    affectorId: sourceId,
    affectedIds: [1],
    details: [{ key: 'life', valueInt32: [amount] }],
  }
}

test('credits each life gain to the source of its resolving ability as the total advances', () => {
  const log = new GameLog()
  const before = applyGsm(initial, {
    gameStateId: 2,
    gameObjects: [
      { instanceId: 102, grpId: 902, visibility: Visibility.Public },
      {
        instanceId: 200,
        type: GameObjectType.Ability,
        visibility: Visibility.Public,
        parentId: 102,
      },
      {
        instanceId: 201,
        type: GameObjectType.Ability,
        visibility: Visibility.Public,
        objectSourceGrpId: 903,
      },
    ],
  })
  const next = applyGsm(before, {
    gameStateId: 3,
    diffDeletedInstanceIds: [200, 201],
    players: [{ systemSeatNumber: 1, lifeTotal: 22 }],
    annotations: [modifiedLife(10, 200, 1), modifiedLife(11, 201, 1)],
  })
  log.append(before, next, false)
  expect(log.snapshot(meta).map((entry) => entry.text)).toEqual([
    'You gain 1 life from Soul Warden (20 → 21).',
    'You gain 1 life from Impassioned Orator (21 → 22).',
  ])
})

test('links a transient resolving ability to the visible source named by its lifecycle rows', () => {
  const before = applyGsm(initial, {
    gameStateId: 2,
    gameObjects: [{ instanceId: 102, grpId: 902, visibility: Visibility.Public }],
  })
  const next = applyGsm(before, {
    gameStateId: 3,
    players: [{ systemSeatNumber: 1, lifeTotal: 21 }],
    annotations: [
      { type: [AnnotationType.AbilityInstanceCreated], affectorId: 102, affectedIds: [200] },
      modifiedLife(10, 200, 1),
      { type: [AnnotationType.AbilityInstanceDeleted], affectorId: 102, affectedIds: [200] },
    ],
  })
  const log = new GameLog()
  log.append(before, next, false)
  expect(log.snapshot(meta)[0]?.text).toBe('You gain 1 life from Soul Warden (20 → 21).')
})

test('uses the life total delta without attribution when annotations do not account for it', () => {
  const next = applyGsm(initial, {
    gameStateId: 2,
    players: [{ systemSeatNumber: 1, lifeTotal: 23 }],
    annotations: [modifiedLife(10, 100, 1)],
  })
  const log = new GameLog()
  log.append(initial, next, false)
  expect(log.snapshot(meta)[0]?.text).toBe('You gain 3 life (20 → 23).')
})

test('a resolving ability does not disclose the face of a hidden source', () => {
  const before = applyGsm(initial, {
    gameStateId: 2,
    gameObjects: [
      { instanceId: 102, grpId: 901, visibility: Visibility.Public, isFacedown: true },
      {
        instanceId: 200,
        type: GameObjectType.Ability,
        visibility: Visibility.Public,
        parentId: 102,
        objectSourceGrpId: 901,
      },
    ],
  })
  const next = applyGsm(before, {
    gameStateId: 3,
    diffDeletedInstanceIds: [102, 200],
    players: [{ systemSeatNumber: 1, lifeTotal: 21 }],
    annotations: [modifiedLife(10, 200, 1)],
  })
  const log = new GameLog()
  log.append(before, next, false)
  expect(log.snapshot(meta)[0]?.text).toBe('You gain 1 life (20 → 21).')
})

function idChanged(origId: number, newId: number): AnnotationInfo {
  return {
    type: [AnnotationType.ObjectIdChanged],
    affectedIds: [origId],
    details: [
      { key: 'orig_id', valueInt32: [origId] },
      { key: 'new_id', valueInt32: [newId] },
    ],
  }
}

function zoneTransfer(id: number, from: number, to: number, category: string): AnnotationInfo {
  return {
    type: [AnnotationType.ZoneTransfer],
    affectedIds: [id],
    details: [
      { key: 'zone_src', valueInt32: [from] },
      { key: 'zone_dest', valueInt32: [to] },
      { key: 'category', valueString: [category] },
    ],
  }
}

const opponentGraveyard = { zoneId: 40, type: ZoneType.Graveyard, ownerSeatId: 2 }
const opponentHand = { zoneId: 41, type: ZoneType.Hand, ownerSeatId: 2 }
const opponentLibrary = { zoneId: 42, type: ZoneType.Library, ownerSeatId: 2 }

test('orders a returned creature’s hit before two distinct causes of death', () => {
  const battlefield = { zoneId: 30, type: ZoneType.Battlefield }
  const returned = applyGsm(initial, {
    gameStateId: 2,
    zones: [opponentGraveyard, battlefield],
    gameObjects: [
      { instanceId: 102, grpId: 902, visibility: Visibility.Public },
      { instanceId: 103, grpId: 903, visibility: Visibility.Public },
    ],
    annotations: [
      zoneTransfer(102, 40, 30, 'Return'),
      {
        type: [AnnotationType.DamageDealt],
        affectorId: 102,
        affectedIds: [103],
        details: [{ key: 'damage', valueInt32: [1] }],
      },
    ],
  })
  const deaths = applyGsm(returned, {
    gameStateId: 3,
    annotations: [
      zoneTransfer(102, 30, 40, 'SBA_ZeroToughness'),
      zoneTransfer(103, 30, 40, 'SBA_Damage'),
    ],
  })
  const log = new GameLog()
  log.append(initial, returned, false)
  log.append(returned, deaths, false)
  expect(log.snapshot(meta).map((entry) => entry.text)).toEqual([
    'Soul Warden returns.',
    'Soul Warden deals 1 damage to Impassioned Orator.',
    'Soul Warden dies with toughness 0 or less.',
    'Impassioned Orator dies after damage.',
  ])
})

test('names the public graveyard card sent to the opponent hand without exposing its new hand identity', () => {
  const before = applyGsm(initial, {
    gameStateId: 2,
    gameObjects: [{ instanceId: 102, grpId: 904, visibility: Visibility.Public }],
    zones: [{ ...opponentGraveyard, objectInstanceIds: [102] }, opponentHand],
  })
  const next = applyGsm(before, {
    gameStateId: 3,
    diffDeletedInstanceIds: [102],
    zones: [opponentGraveyard, { ...opponentHand, objectInstanceIds: [200] }],
    annotations: [
      idChanged(102, 200),
      zoneTransfer(200, opponentGraveyard.zoneId, opponentHand.zoneId, 'Return'),
    ],
  })
  const log = new GameLog()
  log.append(before, next, false)
  expect(log.snapshot(meta)[0]?.text).toBe('Opponent puts Island into their hand.')
  expect(
    visibleHandCards(next.tables, 2, next.viewerSeatId, meta, next.persistentAnnotations.values()),
  ).toEqual([])
})

test('uses the public intermediate card for both moves when it is milled and returned in one frame', () => {
  const before = applyGsm(initial, {
    gameStateId: 2,
    zones: [opponentGraveyard, opponentHand, { ...opponentLibrary, objectInstanceIds: [102] }],
  })
  const next = applyGsm(before, {
    gameStateId: 3,
    zones: [
      { ...opponentHand, objectInstanceIds: [300] },
      opponentLibrary,
      { zoneId: 30, type: ZoneType.Limbo, objectInstanceIds: [102, 200] },
    ],
    gameObjects: [{ instanceId: 200, grpId: 904, visibility: Visibility.Public, zoneId: 30 }],
    annotations: [
      idChanged(102, 200),
      zoneTransfer(200, opponentLibrary.zoneId, opponentGraveyard.zoneId, 'Mill'),
      idChanged(200, 300),
      zoneTransfer(300, opponentGraveyard.zoneId, opponentHand.zoneId, 'Put'),
    ],
  })
  const log = new GameLog()
  log.append(before, next, false)
  expect(log.snapshot(meta).map((entry) => entry.text)).toEqual([
    'Island is milled.',
    'Opponent puts Island into their hand.',
  ])
})

test('a later reveal cannot name an earlier concealed transfer in the same frame', () => {
  const before = applyGsm(initial, {
    gameStateId: 2,
    zones: [opponentGraveyard, opponentHand, { ...opponentLibrary, objectInstanceIds: [102] }],
  })
  const next = applyGsm(before, {
    gameStateId: 3,
    gameObjects: [
      { instanceId: 200, grpId: 901, visibility: Visibility.Private, viewers: [2] },
      { instanceId: 400, grpId: 904, visibility: Visibility.Public },
    ],
    annotations: [
      idChanged(102, 200),
      zoneTransfer(200, opponentLibrary.zoneId, opponentGraveyard.zoneId, 'Mill'),
      idChanged(200, 300),
      zoneTransfer(300, opponentGraveyard.zoneId, opponentHand.zoneId, 'Return'),
      idChanged(300, 400),
    ],
  })
  const log = new GameLog()
  log.append(before, next, false)
  expect(log.snapshot(meta).map((entry) => entry.text)).toEqual([
    'A card is milled.',
    'Opponent puts a card into their hand.',
  ])
})

test('a public identity explains the move into a hidden zone and stops at that move', () => {
  const before = applyGsm(initial, {
    gameStateId: 2,
    gameObjects: [{ instanceId: 102, grpId: 904, visibility: Visibility.Public }],
    zones: [{ ...opponentGraveyard, objectInstanceIds: [102] }, opponentLibrary, opponentHand],
  })
  const next = applyGsm(before, {
    gameStateId: 3,
    diffDeletedInstanceIds: [102],
    zones: [{ ...opponentHand, objectInstanceIds: [300] }, opponentGraveyard],
    annotations: [
      idChanged(102, 200),
      zoneTransfer(200, opponentGraveyard.zoneId, opponentLibrary.zoneId, 'Return'),
      idChanged(200, 300),
      zoneTransfer(300, opponentLibrary.zoneId, opponentHand.zoneId, 'Return'),
    ],
  })
  const log = new GameLog()
  log.append(before, next, false)
  expect(log.snapshot(meta).map((entry) => entry.text)).toEqual([
    'Island returns to the library.',
    'A card returns to hand.',
  ])
})

test('an explicit opening play belongs to its actor, even when bundled into the first snapshot', () => {
  const log = new GameLog()
  const played = {
    ...cast,
    affectorId: 2,
    details: [{ key: 'actionType', valueInt32: [ActionType.Play] }],
  }
  const board = applyGsm(EMPTY_GAME_STATE, {
    type: 1,
    gameStateId: 1,
    gameObjects: [{ instanceId: 100, grpId: 904, visibility: Visibility.Public }],
    annotations: [
      played,
      played,
      {
        id: 4,
        type: [AnnotationType.ZoneTransfer],
        affectedIds: [100],
        details: [{ key: 'category', valueString: ['Resolve'] }],
      },
    ],
  })
  log.append(EMPTY_GAME_STATE, board, true)
  log.append(board, board, true)
  expect(log.snapshot(meta).map((row) => row.text)).toEqual(['Opponent plays Island.'])
})

test('names the objects a player chose for an effect, such as a chosen pile', () => {
  const choice = (id: number, seat: number, value: number, domain?: number): AnnotationInfo => ({
    id,
    type: [AnnotationType.ChoiceResult],
    affectorId: 100,
    affectedIds: [seat],
    details: [
      { key: 'Choice_Value', valueInt32: [value] },
      ...(domain == null ? [] : [{ key: 'Choice_Domain', valueInt32: [domain] }]),
      { key: 'Choice_Sentiment', valueInt32: [1] },
    ],
  })
  const log = new GameLog()
  const chosen = applyGsm(initial, {
    gameStateId: 2,
    gameObjects: [
      { instanceId: 110, grpId: 904, visibility: Visibility.Public },
      { instanceId: 111, grpId: 902, visibility: Visibility.Public },
      { instanceId: 112, grpId: 901, visibility: Visibility.Private, viewers: [2] },
    ],
    annotations: [choice(10, 2, 110), choice(11, 2, 111), choice(12, 2, 112), choice(13, 2, 3, 6)],
  })
  log.append(initial, chosen, false)
  const empty = applyGsm(chosen, { gameStateId: 3, annotations: [choice(14, 1, -1)] })
  log.append(chosen, empty, false)
  expect(log.snapshot(meta).map((entry) => entry.text)).toEqual([
    'Opponent chooses Island, Soul Warden and a card for Shock.',
    'Opponent chooses Black for Shock.',
    'You choose nothing for Shock.',
  ])
})

test('names a creature type, colors, a card name and numbers a player chose', () => {
  const row = (
    id: number,
    seat: number,
    value: number,
    extra: AnnotationInfo['details'] = [],
  ): AnnotationInfo => ({
    id,
    type: [AnnotationType.ChoiceResult],
    affectorId: 100,
    affectedIds: [seat],
    details: [{ key: 'Choice_Value', valueInt32: [value] }, ...(extra ?? [])],
  })
  const list = (domain: number) => [{ key: 'Choice_Domain', valueInt32: [domain] }]
  const log = new GameLog()
  const steps = [
    [row(10, 2, SubType.Elf, list(StaticList.SubTypes))],
    [
      row(11, 1, CardColor.White, list(StaticList.Colors)),
      row(12, 1, CardColor.Blue, list(StaticList.Colors)),
    ],
    [row(13, 2, 902, list(StaticList.CardNames))],
    [row(14, 2, 7, [{ key: 'Choice_Domain', valueString: ['number'] }])],
    [row(15, 2, 3, [{ key: 'Choice_Options', valueInt32: [1] }])],
    // A list without names to show gets no line.
    [row(16, 2, 2, list(StaticList.CounterTypes))],
  ]
  let state = initial
  for (const [index, annotations] of steps.entries()) {
    const next = applyGsm(state, { gameStateId: index + 2, annotations })
    log.append(state, next, false)
    state = next
  }
  expect(log.snapshot(meta).map((entry) => entry.text)).toEqual([
    'Opponent chooses Elf for Shock.',
    'You choose White and Blue for Shock.',
    'Opponent chooses Soul Warden for Shock.',
    'Opponent chooses 7 for Shock.',
    'Opponent chooses 3 at random for Shock.',
  ])
})

test('logs a random-number row as a number chosen at random, never as a card', () => {
  // protocol: ChoiceResult.random-number: no Choice_Domain, Choice_Options 1, sentiment 5.
  const randomNumber: AnnotationInfo = {
    id: 20,
    type: [AnnotationType.ChoiceResult],
    affectorId: 100,
    affectedIds: [2],
    details: [
      { key: 'Choice_Value', valueInt32: [4] },
      { key: 'Choice_Options', valueInt32: [1] },
      { key: 'Choice_Sentiment', valueInt32: [5] },
    ],
  }
  const log = new GameLog()
  log.append(initial, applyGsm(initial, { gameStateId: 2, annotations: [randomNumber] }), false)
  const lines = log.snapshot(meta).map((entry) => entry.text)
  expect(lines).toEqual(['Opponent chooses 4 at random for Shock.'])
  expect(lines.join('\n')).not.toContain('card')
})

test('logs each die with the number thrown and what it counts as, and each coin', () => {
  const die = (id: number, seat: number, natural: number, result: number, ignored = 'FALSE') => ({
    id,
    type: [AnnotationType.DieRoll],
    affectorId: 100,
    affectedIds: [seat],
    details: [
      { key: 'Faces', valueInt32: [20] },
      { key: 'NaturalResult', valueInt32: [natural] },
      { key: 'Result', valueInt32: [result] },
      { key: 'Ignored', valueString: [ignored] },
    ],
  })
  const coin = (id: number, seat: number, result: number) => ({
    id,
    type: [AnnotationType.CoinFlip],
    affectorId: 100,
    affectedIds: [seat],
    details: [{ key: 'CoinFlipResult', valueInt32: [result] }],
  })
  const log = new GameLog()
  log.append(EMPTY_GAME_STATE, initial, true)
  const rolled = applyGsm(initial, {
    gameStateId: 2,
    annotations: [
      die(1, 1, 12, 12),
      die(2, 2, 12, 14),
      die(3, 1, 3, 3, 'TRUE'),
      coin(4, 1, 1),
      coin(5, 2, 2),
    ],
  })
  log.append(initial, rolled, false)
  expect(log.snapshot(meta).map((entry) => entry.text)).toEqual([
    'You roll a d20 for Shock: 12.',
    'Opponent rolls a d20 for Shock: 12, changed to 14.',
    'You roll a d20 for Shock: 3, ignored.',
    'You win a coin flip for Shock.',
    'Opponent loses a coin flip for Shock.',
  ])
})

test('logs who becomes the monarch', () => {
  const log = new GameLog()
  log.append(EMPTY_GAME_STATE, initial, true)
  const gain = (id: number, seat: number, type: number): AnnotationInfo => ({
    id,
    type: [AnnotationType.GainDesignation],
    affectorId: seat,
    affectedIds: [seat],
    details: [{ key: 'DesignationType', valueInt32: [type] }],
  })
  const mine = applyGsm(initial, { gameStateId: 2, annotations: [gain(5, 1, 2)] })
  log.append(initial, mine, false)
  const theirs = applyGsm(mine, { gameStateId: 3, annotations: [gain(6, 2, 2)] })
  log.append(mine, theirs, false)
  // The city's blessing arrives as the same kind of row.
  const blessed = applyGsm(theirs, { gameStateId: 4, annotations: [gain(7, 1, 6)] })
  log.append(theirs, blessed, false)
  expect(log.snapshot(meta).map((entry) => entry.text)).toEqual([
    'You become the monarch.',
    'Opponent becomes the monarch.',
  ])
})

test('a public reveal remains readable after the temporary views retire for either seat', () => {
  for (const viewerSeatId of [1, 2]) {
    const log = new GameLog()
    const before = { ...initial, viewerSeatId }
    log.append(EMPTY_GAME_STATE, before, true)
    const shown = applyGsm(before, {
      gameStateId: 2,
      gameObjects: [201, 202].map((instanceId) => ({
        instanceId,
        type: GameObjectType.RevealedCard,
        visibility: Visibility.Public,
        grpId: 904,
      })),
      persistentAnnotations: [201, 202].map((id) => ({
        id,
        type: [AnnotationType.CardRevealed],
        affectedIds: [id],
        affectorId: 300,
      })),
    })
    log.append(before, shown, false)
    const held = applyGsm(shown, {
      gameStateId: 3,
      persistentAnnotations: [
        { id: 203, type: [AnnotationType.CardRevealed], affectedIds: [201], affectorId: 300 },
      ],
    })
    log.append(shown, held, false)
    const retired = applyGsm(held, {
      gameStateId: 4,
      diffDeletedInstanceIds: [201, 202],
      diffDeletedPersistentAnnotationIds: [201, 202, 203],
    })
    log.append(held, retired, false)
    expect(log.snapshot(meta).map((entry) => entry.text)).toEqual([
      'Island and Island are revealed.',
    ])
  }
})

test('only the player who looked learns the chosen face-down attacker, even after the view retires', () => {
  for (const viewerSeatId of [1, 2, 3]) {
    const log = new GameLog()
    const before = applyGsm(
      { ...initial, viewerSeatId },
      {
        gameStateId: 2,
        // With one opponent left, a table reveal can have the same view as a private look.
        players: [{ systemSeatNumber: 3, status: PlayerStatus.Removed }],
        zones: [{ zoneId: 28, type: ZoneType.Battlefield, objectInstanceIds: [101, 102] }],
        gameObjects: [101, 102].map((instanceId) => ({
          instanceId,
          type: GameObjectType.Card,
          controllerSeatId: 2,
          ownerSeatId: 2,
          zoneId: 28,
          isFacedown: true,
          attackState: AttackState.Attacking,
          visibility: Visibility.Public,
        })),
      },
    )
    log.append(EMPTY_GAME_STATE, before, true)
    const shown = applyGsm(before, {
      gameStateId: 3,
      zones: [{ zoneId: 40, type: ZoneType.Revealed, ownerSeatId: 2, objectInstanceIds: [201] }],
      gameObjects: [
        {
          instanceId: 201,
          type: GameObjectType.RevealedCard,
          zoneId: 28,
          ownerSeatId: 2,
          grpId: 902,
          visibility: Visibility.Private,
          viewers: [1],
        },
      ],
      annotations: [{ id: 1, type: [AnnotationType.RevealedCardCreated], affectedIds: [201] }],
    })
    log.append(before, shown, false)
    const board = buildBoardProjection(shown, meta, false)
    const attackers = board.seatBoards?.find((seat) => seat.player.seatId === 2)?.battlefield ?? []
    expect(attackers.map((card) => card.faceDown && card.attacking)).toEqual([true, true])
    expect(attackers.some((card) => card.name === 'Soul Warden' || card.hiddenFace)).toBe(false)
    if (viewerSeatId !== 1) {
      expect(board.inspectableCards.some((card) => card.grpId === 902)).toBe(false)
    }
    const retired = applyGsm(shown, {
      gameStateId: 4,
      diffDeletedInstanceIds: [201],
    })
    log.append(shown, retired, false)
    expect(log.snapshot(new Map()).map((entry) => entry.text)).toEqual(
      viewerSeatId === 1 ? ['You see a card.'] : [],
    )
    expect(log.snapshot(meta).map((entry) => entry.text)).toEqual(
      viewerSeatId === 1 ? ['You see Soul Warden.'] : [],
    )
  }
})

test('a private look needs a visible creation row and a private battlefield view', () => {
  const log = new GameLog()
  log.append(EMPTY_GAME_STATE, initial, true)
  const views = [
    { instanceId: 201, zoneId: 29 },
    { instanceId: 202, visibility: Visibility.Public },
    { instanceId: 203, type: GameObjectType.Card },
    { instanceId: 204, viewers: [] },
    { instanceId: 205 },
    { instanceId: 206 },
  ]
  const state = applyGsm(initial, {
    gameStateId: 2,
    zones: [
      { zoneId: 28, type: ZoneType.Battlefield },
      { zoneId: 29, type: ZoneType.Library },
    ],
    gameObjects: views.map((view) => ({
      zoneId: 28,
      type: GameObjectType.RevealedCard,
      grpId: 901,
      visibility: Visibility.Private,
      viewers: [1],
      ...view,
    })),
    annotations: [201, 202, 203, 204, 205, 207].map((id) => ({
      id,
      type: [AnnotationType.RevealedCardCreated],
      affectedIds: [id],
      excludedSeatIds: id === 205 ? [1] : [],
    })),
  })
  log.append(initial, state, false)
  expect(log.snapshot(meta)).toEqual([])
})

test('a private look, an excluded row and ordinary hand identities never become public reveals', () => {
  const log = new GameLog()
  log.append(EMPTY_GAME_STATE, initial, true)
  const state = applyGsm(initial, {
    gameStateId: 2,
    gameObjects: [201, 202, 203, 204].map((instanceId) => ({
      instanceId,
      grpId: 901,
      type: instanceId === 203 ? GameObjectType.Card : GameObjectType.RevealedCard,
      visibility: instanceId === 201 ? Visibility.Private : Visibility.Public,
      viewers: [1],
    })),
    persistentAnnotations: [201, 202, 203, 205].map((id) => ({
      id,
      type: [AnnotationType.CardRevealed],
      affectedIds: [id],
      excludedSeatIds: id === 202 ? [1] : [],
    })),
  })
  log.append(initial, state, false)
  expect(log.snapshot(meta)).toEqual([])
})

const revealedView = (instanceId: number, grpId: number, ownerSeatId: number): GameObjectInfo => ({
  instanceId,
  grpId,
  ownerSeatId,
  type: GameObjectType.RevealedCard,
  visibility: Visibility.Public,
})
const revealRow = (view: number, affectorId: number): AnnotationInfo => ({
  id: view,
  type: [AnnotationType.CardRevealed],
  affectedIds: [view],
  affectorId,
})

test('reveals by two effects, or of two players, stay on separate lines', () => {
  const log = new GameLog()
  log.append(EMPTY_GAME_STATE, initial, true)
  const shown = applyGsm(initial, {
    gameStateId: 2,
    gameObjects: [
      { instanceId: 300, grpId: 902, visibility: Visibility.Public },
      { instanceId: 301, grpId: 903, visibility: Visibility.Public },
      revealedView(201, 904, 1),
      revealedView(202, 900, 2),
      revealedView(203, 904, 1),
    ],
    persistentAnnotations: [revealRow(201, 300), revealRow(202, 300), revealRow(203, 301)],
  })
  log.append(initial, shown, false)
  expect(log.snapshot(meta).map((entry) => entry.text)).toEqual([
    'Soul Warden reveals Island.',
    'Soul Warden reveals Shock.',
    'Impassioned Orator reveals Island.',
  ])
})

test('a reveal of the whole hand names a companion whose view was already standing', () => {
  const log = new GameLog()
  const before = applyGsm(initial, { gameStateId: 2, gameObjects: [revealedView(201, 902, 2)] })
  log.append(EMPTY_GAME_STATE, before, true)
  const shown = applyGsm(before, {
    gameStateId: 3,
    gameObjects: [revealedView(202, 904, 2)],
    persistentAnnotations: [revealRow(201, 100), revealRow(202, 100)],
  })
  log.append(before, shown, false)
  expect(log.snapshot(meta).map((entry) => entry.text)).toEqual([
    'Shock reveals Soul Warden and Island.',
  ])
})

test('a scheme stays readable after leaving command even when metadata arrives late', () => {
  const log = new GameLog()
  const motion = {
    type: [AnnotationType.SyntheticEvent],
    affectorId: 2,
    affectedIds: [2],
    details: [
      { key: 'type', valueInt32: [1000] },
      { key: 'grp_id', valueInt32: [905] },
    ],
  }
  const state = applyGsm(initial, {
    gameStateId: 2,
    annotations: [motion, { ...motion, details: [] }],
  })
  log.append(initial, state, false)
  expect([...log.schemeIds()]).toEqual([905])
  expect(
    log.snapshot(new Map([[905, { name: 'The Test', rulesText: 'Draw a card.' }]])),
  ).toMatchObject([
    {
      text: 'Opponent sets The Test in motion.',
    },
  ])
  const cards = new Map([[905, { name: 'The Test', rulesText: 'Draw a card.' }]])
  for (let id = 3; id <= GAME_LOG_LIMIT + 2; id++) {
    log.append(initial, applyGsm(initial, { gameStateId: id, annotations: [cast] }), false)
  }
  expect(log.snapshot(cards)[0]?.id).toBe(1)
  expect(log.lastScheme(cards)).toEqual({ name: 'The Test', rules: 'Draw a card.' })
  expect(log.lastScheme(cards, 1)).toBeUndefined()
  log.append(state, initial, true)
  expect(log.lastScheme(cards)).toBeUndefined()
})
