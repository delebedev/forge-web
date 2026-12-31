import { expect, test } from 'bun:test'
import type { CardView } from '@engine/state/gre-view-types'
import { AnnotationType, GameObjectType, GREMessageType, ZoneType } from '@engine/generated/gre'
import { applyGsm, EMPTY_GAME_STATE } from '@engine/state/gre-accumulator'
import { buildBoardProjection } from '@engine/state/gre-projection'
import type { GreFrameSink, GreFrameSource } from '@engine/runtime/gre-frame-source'
import { parseGreCardMeta } from '@engine/runtime/gre-card-meta'
import { GreDispatch } from '@engine/runtime/gre-dispatch'
import { dispatchHost, viewFor } from '@engine/testing/prompt-test-harness'
import type { TargetPromptView } from '@engine/state/gre-prompt-types'
import { diffGameState, fullGameState } from '@engine/testing/gre-test-frames'
import { isRenderableStackCard, stackEntries, stackTargetNames } from './stack'

/** A stack entry with no card details resolved — how every entry starts. */
function entry(over: Partial<CardView> = {}): CardView {
  return {
    instanceId: 1,
    grpId: 94894,
    name: 'grpId 94894',
    typeLine: '',
    manaCost: '',
    powerToughness: '',
    tapped: false,
    attacking: false,
    playableLand: false,
    playableSpell: false,
    playableActivation: false,
    controllerSeatId: 1,
    ...over,
  }
}

test('a card is drawn before its details arrive', () => {
  // The regression this replaces: excluding anything still labelled by grpId
  // also hid real spells whose lookup had not landed, so the pile read as empty
  // for the length of the fetch — and forever where no lookup was reachable.
  expect(isRenderableStackCard(entry({ objectType: 1 }))).toBe(true)
})

test('a token on the stack is drawn', () => {
  expect(isRenderableStackCard(entry({ objectType: 2 }))).toBe(true)
})

test('an ability is not drawn as a card', () => {
  // It is a real stack entry with no card of its own, and these pile up in a
  // long game watched from the outside.
  expect(isRenderableStackCard(entry({ objectType: GameObjectType.Ability }))).toBe(false)
  expect(isRenderableStackCard(entry({ objectType: GameObjectType.TriggerHolder }))).toBe(false)
})

test('with no kind reported, having details is what decides', () => {
  expect(isRenderableStackCard(entry())).toBe(false)
  expect(isRenderableStackCard(entry({ typeLine: 'Creature — Goblin' }))).toBe(true)
  expect(isRenderableStackCard(entry({ name: 'Shock', manaCost: '{R}' }))).toBe(true)
})

test('the queue retains every spell and ability in resolution order', () => {
  const cards = Array.from({ length: 6 }, (_, index) =>
    entry({ instanceId: 6 - index, objectType: 1, name: `Spell ${6 - index}` }),
  )
  cards.unshift(
    entry({ instanceId: 7, objectType: GameObjectType.Ability, name: 'Activated ability' }),
  )
  cards.push(entry({ instanceId: 8, objectType: GameObjectType.TriggerHolder, name: 'Holder' }))
  const entries = stackEntries(cards, 1)
  expect(entries).toHaveLength(7)
  expect(entries[0]?.context).toContain('Resolves next')
  expect(entries.slice(1).every((entry) => !entry.context.includes('Resolves next'))).toBe(true)
  expect(entries.map((e) => e.source.name)).toEqual([
    'Activated ability',
    'Spell 6',
    'Spell 5',
    'Spell 4',
    'Spell 3',
    'Spell 2',
    'Spell 1',
  ])
  expect(cards[0]?.name).toBe('Activated ability')
})

test('a trigger from an emblem is named as an emblem ability, one from a card is not', () => {
  const trigger = (objectType: number) =>
    stackEntries(
      [
        entry({
          objectType: GameObjectType.Ability,
          rulesText: 'You gain 1 life.',
          sourceCard: entry({ instanceId: 2, objectType, name: 'Sephiroth' }),
        }),
      ],
      1,
    )[0]!
  expect(trigger(GameObjectType.Emblem)).toMatchObject({ emblem: true })
  expect(trigger(GameObjectType.Emblem).context).toBe(
    'Resolves next · You · Emblem ability · You gain 1 life.',
  )
  expect(trigger(GameObjectType.Card).context).not.toContain('Emblem')
})

for (const order of [
  [10, 20],
  [20, 10],
]) {
  test(`store projection and panel preserve Stack order ${order.join(',')}`, async () => {
    const previousLocation = Object.getOwnPropertyDescriptor(globalThis, 'location')
    try {
      Object.defineProperty(globalThis, 'location', {
        configurable: true,
        value: new URL('http://localhost'),
      })
      const { GreStore } = await import('@engine/runtime/gre-store')
      const store = new GreStore()
      let sink: GreFrameSink | undefined
      const source: GreFrameSource = {
        canSend: false,
        isOpen: true,
        start(value) {
          sink = value
        },
        stop() {},
        send() {},
      }
      store.attachSource(source)
      store.seedCardMeta(
        new Map([
          [9001, { grpId: 9001, name: 'Stack spell' }],
          [9002, { grpId: 9002, name: 'Stack ability' }],
        ]),
      )
      const stackZone = { zoneId: 27, type: ZoneType.Stack, ownerSeatId: 0 }
      sink!.onBatch({
        byteLength: 0,
        messages: [
          fullGameState(1, {
            zones: [{ ...stackZone, objectInstanceIds: order }],
            gameObjects: [
              {
                instanceId: 20,
                grpId: 9001,
                type: 1,
                zoneId: 27,
                ownerSeatId: 1,
                controllerSeatId: 1,
              },
              {
                instanceId: 10,
                grpId: 9002,
                type: GameObjectType.Ability,
                zoneId: 27,
                parentId: 20,
                ownerSeatId: 1,
                controllerSeatId: 1,
              },
            ],
          }),
        ],
      })
      const entries = stackEntries(store.stack, 1)
      expect(store.stack.map((card) => card.instanceId)).toEqual(order)
      expect(entries[0]?.id).toBe(order[0])
      expect(entries[0]?.context).toContain('Resolves next')
      sink!.onBatch({
        byteLength: 0,
        messages: [
          diffGameState(2, {
            zones: [{ ...stackZone, objectInstanceIds: [order[1]!] }],
            diffDeletedInstanceIds: [order[0]!],
          }),
        ],
      })
      const after = stackEntries(store.stack, 1)
      expect(store.stack.map((card) => card.instanceId)).toEqual([order[1]])
      expect(after[0]?.id).toBe(order[1])
      store.disconnect()
    } finally {
      if (previousLocation) {
        Object.defineProperty(globalThis, 'location', previousLocation)
      } else {
        Reflect.deleteProperty(globalThis, 'location')
      }
    }
  })
}

test('an unlisted activated ability resolves before a listed spell in the panel', () => {
  const initial = applyGsm(EMPTY_GAME_STATE, {
    gameStateId: 1,
    zones: [{ zoneId: 40, type: ZoneType.Stack, ownerSeatId: 0, objectInstanceIds: [301] }],
    gameObjects: [
      { instanceId: 301, grpId: 900002, type: 1, zoneId: 40, ownerSeatId: 1, controllerSeatId: 1 },
    ],
  })
  const activated = applyGsm(initial, {
    gameStateId: 2,
    gameObjects: [
      {
        instanceId: 100,
        grpId: 200005472,
        type: 1,
        ownerSeatId: 1,
        controllerSeatId: 1,
        isTapped: true,
      },
      {
        instanceId: 302,
        grpId: 900001,
        type: GameObjectType.Ability,
        zoneId: 40,
        parentId: 100,
        ownerSeatId: 1,
        controllerSeatId: 1,
      },
    ],
  })
  const cards = buildBoardProjection(
    activated,
    new Map([
      [
        200005472,
        {
          grpId: 200005472,
          name: 'Concealing Curtains',
          imageUrl: 'https://cards.scryfall.io/normal/front/curtains.jpg',
        },
      ],
    ]),
    false,
  ).stack
  const [first] = stackEntries(cards, 1)
  expect(cards.map((card) => card.instanceId)).toEqual([302, 301])
  expect(first?.id).toBe(302)
  expect(first?.source.id).toBe(100)
  expect(first?.source.art).toBe('https://cards.scryfall.io/art_crop/front/curtains.jpg')
  expect(first?.source.name).toBe('Concealing Curtains')
  expect(first?.ability).toBe(true)
  const resynced = applyGsm(activated, {
    type: 1,
    gameStateId: 3,
    zones: [{ zoneId: 40, type: ZoneType.Stack, ownerSeatId: 0, objectInstanceIds: [301] }],
    gameObjects: [
      { instanceId: 301, grpId: 900002, type: 1, zoneId: 40, ownerSeatId: 1, controllerSeatId: 1 },
      {
        instanceId: 302,
        grpId: 900001,
        type: GameObjectType.Ability,
        zoneId: 40,
        parentId: 100,
        ownerSeatId: 1,
        controllerSeatId: 1,
      },
    ],
  })
  expect(resynced.tables.objects.has(302)).toBe(true)
  expect(
    buildBoardProjection(resynced, new Map(), false).stack.map((card) => card.instanceId),
  ).toEqual([301])
  expect(resynced.tables.stackAbilityOrder).toEqual([])
})

test("an opponent spell names the viewer's creature it targets", () => {
  const state = applyGsm(EMPTY_GAME_STATE, {
    gameStateId: 1,
    players: [{ systemSeatNumber: 1 }, { systemSeatNumber: 2 }],
    zones: [
      { zoneId: 28, type: ZoneType.Battlefield, ownerSeatId: 0, objectInstanceIds: [101] },
      { zoneId: 27, type: ZoneType.Stack, ownerSeatId: 0, objectInstanceIds: [112] },
    ],
    gameObjects: [
      { instanceId: 101, grpId: 9101, type: 1, zoneId: 28, ownerSeatId: 1, controllerSeatId: 1 },
      { instanceId: 112, grpId: 9112, type: 1, zoneId: 27, ownerSeatId: 2, controllerSeatId: 2 },
    ],
    persistentAnnotations: [{ id: 7, type: [26], affectorId: 112, affectedIds: [101] }],
  })
  const board = buildBoardProjection(
    state,
    new Map([
      [9101, { grpId: 9101, name: 'Grizzly Bears' }],
      [9112, { grpId: 9112, name: 'Murder' }],
    ]),
    false,
  )
  const targets = stackTargetNames(board.targetArrows, [...board.battlefield, ...board.stack])
  expect(targets.get(112)).toEqual(['Grizzly Bears'])
  expect(stackEntries(board.stack, 1, targets)[0]?.context).toContain('Target: Grizzly Bears')
})

test('player targets read from the viewer side and replays use seat sides', () => {
  const arrows = [
    { id: 'a', kind: 'targetSpec' as const, from: '50', to: 'self' },
    { id: 'b', kind: 'targetSpec' as const, from: '50', to: 'opponent' },
    { id: 'c', kind: 'combat' as const, from: '60', to: 'opponent' },
  ]

  expect(stackTargetNames(arrows, []).get(50)).toEqual(['You', 'Opponent'])
  expect(stackTargetNames(arrows, [], true).get(50)).toEqual(['Near side', 'Far side'])
  expect(stackTargetNames(arrows, []).has(60)).toBe(false)
})

test('a multiplayer spell identifies its controller and each player it targets', () => {
  const seats = new Map([
    [1, 'You'],
    [3, 'Ghalta'],
    [4, 'Krenko'],
  ])
  const spell = entry({ instanceId: 50, controllerSeatId: 4, name: 'Lightning Bolt' })
  const targets = stackTargetNames(
    [{ id: 'a', kind: 'targetSpec', from: '50', to: '3' }],
    [spell],
    false,
    seats,
  )
  const [top] = stackEntries([spell], 1, targets, undefined, false, seats)
  expect(top.owner).toBe('Krenko')
  expect(top.target).toBe('Target: Ghalta')
})

test('a stack entry without confirmed targets shows no target line', () => {
  expect(stackEntries([entry({ objectType: 1, name: 'Divination' })], 1)[0]?.target).toBe('')
})

test('a ward ability names its source once and points to the spell that triggered it', () => {
  const sourceCard = entry({ instanceId: 41, name: 'Vren, the Relentless' })
  const ability = entry({
    objectType: GameObjectType.Ability,
    sourceCard,
    rulesText: 'Ward {2}',
    triggeredBy: [
      { instanceId: 41, name: sourceCard.name },
      { instanceId: 56, name: 'Lightning Bolt' },
    ],
  })
  const [ward] = stackEntries([ability], 1)
  expect(ward.effect).toBe('Ward {2}')
  expect(ward.cause).toBe('Triggered by Lightning Bolt')
  expect(ward.causes).toEqual([{ instanceId: 56, name: 'Lightning Bolt' }])
  expect(ward.target).toBe('')
})

test('a modal ability keeps separate lines and names only its proven targeted mode', () => {
  const meta = parseGreCardMeta({
    42: {
      name: 'Shambling Ghast',
      rulesText:
        'When Shambling Ghast dies, choose one —\n• Deal 2 damage.\n• Destroy a colorless permanent.',
      abilities: {
        600: {
          text: 'When Shambling Ghast dies, ABILITY',
          modalChildGrpIds: [601, 602],
        },
        601: { text: 'Deal 2 damage.' },
        602: { text: 'Destroy a colorless permanent.' },
        700: { text: 'Tap target creature.' },
      },
    },
  })
  const ability = (instanceId: number, grpId: number) => ({
    instanceId,
    grpId,
    type: GameObjectType.Ability,
    zoneId: 27,
    objectSourceGrpId: 42,
  })
  const before = applyGsm(EMPTY_GAME_STATE, {
    gameStateId: 1,
    zones: [{ zoneId: 27, type: ZoneType.Stack, objectInstanceIds: [50, 51, 52] }],
    gameObjects: [ability(50, 600), ability(51, 600), ability(52, 700)],
  })
  const labels = (state = before, targeting?: TargetPromptView) =>
    stackEntries(buildBoardProjection(state, meta, false).stack, 1, undefined, targeting)
      .map((entry) => entry.context)
      .join('\n')
  expect(labels()).toContain(
    'When Shambling Ghast dies, choose one —\n• Deal 2 damage.\n• Destroy a colorless permanent.',
  )
  expect(labels()).not.toContain('ABILITY')
  expect(labels()).not.toContain('Chosen mode:')

  const dispatch = new GreDispatch(
    dispatchHost({ tables: () => before.tables, cardMeta: () => meta }),
  )
  dispatch.applyFamilyRequest({
    type: GREMessageType.SelectTargetsReq,
    msgId: 2,
    gameStateId: 1,
    selectTargetsReq: {
      sourceId: 50,
      abilityGrpId: 601,
      targets: [{ targetIdx: 1, targetingAbilityGrpId: 601 }],
    },
  })
  const targeting = viewFor(dispatch, 'targets')
  expect(targeting.targetingAbilityGrpIds).toEqual([601])
  const choosing = labels(before, targeting)
  expect(choosing).toContain('Chosen mode: Deal 2 damage.')
  expect(choosing.match(/Chosen mode:/g)).toHaveLength(1)

  const spec = (id: number, affectorId: number, grpId: number) => ({
    id,
    type: [AnnotationType.TargetSpec],
    affectorId,
    affectedIds: [1],
    details: [{ key: 'abilityGrpId', valueInt32: [grpId] }],
  })
  for (const excluded of [{ excludedSeatIds: [1] }, { temporarilyExcludedSeatIds: [1] }]) {
    const hidden = applyGsm(before, {
      gameStateId: 2,
      persistentAnnotations: [{ ...spec(1, 50, 601), ...excluded }],
    })
    expect(labels(hidden)).not.toContain('Chosen mode:')
    expect(buildBoardProjection(hidden, meta, false).targetArrows).toEqual([])
  }
  const confirmed = applyGsm(before, {
    gameStateId: 2,
    persistentAnnotations: [spec(1, 50, 601), spec(2, 51, 700), spec(3, 52, 601)],
  })
  expect(labels(confirmed)).toContain('Chosen mode: Deal 2 damage.')
  expect(labels(confirmed).match(/Chosen mode:/g)).toHaveLength(1)
  const retired = applyGsm(confirmed, {
    gameStateId: 3,
    diffDeletedPersistentAnnotationIds: [1],
  })
  expect(labels(retired)).not.toContain('Chosen mode:')
})

test('the named targeting effect stays with its stack entry and is available in inspection', () => {
  const printed = 'Choose two — Exile target creature. Draw a card.'
  const spell = entry({
    name: 'Modal spell',
    instanceId: 50,
    objectType: GameObjectType.Card,
    rulesText: printed,
  })
  const effect = 'Exile target creature.'
  const entries = stackEntries([{ ...spell, instanceId: 51 }, spell], 1, undefined, {
    kind: 'targets',
    interactionKey: 1,
    message: 'Choose a target',
    source: { instanceId: 50, name: spell.name },
    activeEffect: effect,
    candidates: [],
  })
  expect(entries.map((entry) => entry.effect)).toEqual([printed, effect])
  expect(entries[1]?.context).toContain(effect)
})

test('a self-trigger keeps its link without using a line to repeat its source', () => {
  const sourceCard = entry({ instanceId: 41, name: 'Wall of Runes' })
  const source = { instanceId: 41, name: sourceCard.name }
  const [ability] = stackEntries(
    [entry({ objectType: GameObjectType.Ability, sourceCard, triggeredBy: [source] })],
    1,
  )
  expect(ability.cause).toBe('')
  expect(ability.causes).toEqual([source])
})
