import { expect, test } from 'bun:test'
import type { CardView } from '@engine/state/gre-view-types'
import { AnnotationType, GameObjectType, GREMessageType, ZoneType } from '@engine/generated/gre'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { applyGsm, EMPTY_GAME_STATE } from '@engine/state/gre-accumulator'
import { buildBoardProjection } from '@engine/state/gre-projection'
import type { GreFrameSink, GreFrameSource } from '@engine/runtime/gre-frame-source'
import { parseGreCardMeta } from '@engine/runtime/gre-card-meta'
import { GreDispatch } from '@engine/runtime/gre-dispatch'
import { dispatchHost, viewFor } from '@engine/testing/prompt-test-harness'
import type { TargetPromptView } from '@engine/state/gre-prompt-types'
import { diffGameState, fullGameState } from '@engine/testing/gre-test-frames'
import { isRenderableStackCard, StackPanel, stackTargetNames } from './StackPanel'

/** A stack entry with no card details resolved — how every entry starts. */
function entry(over: Partial<CardView> = {}): CardView {
  return {
    instanceId: 1,
    grpId: 94894,
    name: 'grpId 94894',
    typeLine: '',
    manaCost: '',
    powerToughness: '',
    imageUrl: '',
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
  const html = renderToStaticMarkup(createElement(StackPanel, { cards, viewerSeatId: 1 }))
  expect(html).toContain('data-count="7"')
  expect(html).toContain('Activated ability')
  expect(html).not.toContain('Holder')
  expect(html.indexOf('Activated ability')).toBeLessThan(html.indexOf('Spell 6'))
  expect(html.indexOf('Spell 6')).toBeLessThan(html.indexOf('Spell 1'))
  expect(cards[0]?.name).toBe('Activated ability')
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
      const html = renderToStaticMarkup(
        createElement(StackPanel, { cards: store.stack, viewerSeatId: 1 }),
      )
      expect(store.stack.map((card) => card.instanceId)).toEqual(order)
      expect(html.match(/data-instance-id="(\d+)"/)?.[1]).toBe(String(order[0]))
      expect(html).toContain('Resolves next')
      sink!.onBatch({
        byteLength: 0,
        messages: [
          diffGameState(2, {
            zones: [{ ...stackZone, objectInstanceIds: [order[1]!] }],
            diffDeletedInstanceIds: [order[0]!],
          }),
        ],
      })
      const after = renderToStaticMarkup(
        createElement(StackPanel, { cards: store.stack, viewerSeatId: 1 }),
      )
      expect(store.stack.map((card) => card.instanceId)).toEqual([order[1]])
      expect(after.match(/data-instance-id="(\d+)"/)?.[1]).toBe(String(order[1]))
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
  const html = renderToStaticMarkup(createElement(StackPanel, { cards, viewerSeatId: 1 }))
  expect(cards.map((card) => card.instanceId)).toEqual([302, 301])
  expect(html.match(/data-instance-id="(\d+)"/)?.[1]).toBe('302')
  expect(html).toContain('data-zone="stack"')
  expect(html).toContain('data-instance-id="302"')
  expect(html).toContain('data-instance-id="100"')
  expect(html).toContain('src="https://cards.scryfall.io/art_crop/front/curtains.jpg"')
  expect(html).not.toContain('src="https://cards.scryfall.io/normal/front/curtains.jpg"')
  expect(html).toContain('Concealing Curtains')
  expect(html).toContain('Ability')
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
  const html = renderToStaticMarkup(
    createElement(StackPanel, {
      cards: board.stack,
      viewerSeatId: 1,
      canRespond: true,
      targetsFor: (instanceId: number) => targets.get(instanceId),
    }),
  )

  expect(targets.get(112)).toEqual(['Grizzly Bears'])
  expect(html).toContain('data-stack-targets')
  expect(html).toMatch(/Target<\/span> Grizzly Bears/)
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

test('a stack entry without confirmed targets shows no target line', () => {
  const html = renderToStaticMarkup(
    createElement(StackPanel, {
      cards: [entry({ objectType: 1, name: 'Divination' })],
      viewerSeatId: 1,
      targetsFor: () => undefined,
    }),
  )
  expect(html).not.toContain('data-stack-targets')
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
  const html = (state = before, targeting?: TargetPromptView) =>
    renderToStaticMarkup(
      createElement(StackPanel, {
        cards: buildBoardProjection(state, meta, false).stack,
        targeting,
      }),
    )
  expect(html()).toContain(
    'When Shambling Ghast dies, choose one —<br/>• Deal 2 damage.<br/>• Destroy a colorless permanent.',
  )
  expect(html()).not.toContain('ABILITY')
  expect(html()).not.toContain('data-stack-chosen-mode')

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
  const choosing = html(before, targeting)
  expect(choosing).toContain('Chosen mode</span> Deal 2 damage.')
  expect(choosing.match(/data-stack-chosen-mode/g)).toHaveLength(1)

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
    expect(html(hidden)).not.toContain('data-stack-chosen-mode')
    expect(buildBoardProjection(hidden, meta, false).targetArrows).toEqual([])
  }
  const confirmed = applyGsm(before, {
    gameStateId: 2,
    persistentAnnotations: [spec(1, 50, 601), spec(2, 51, 700), spec(3, 52, 601)],
  })
  expect(html(confirmed)).toContain('Chosen mode</span> Deal 2 damage.')
  expect(html(confirmed).match(/data-stack-chosen-mode/g)).toHaveLength(1)
  const retired = applyGsm(confirmed, {
    gameStateId: 3,
    diffDeletedPersistentAnnotationIds: [1],
  })
  expect(html(retired)).not.toContain('data-stack-chosen-mode')
})
