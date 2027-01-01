import { expect, test } from 'bun:test'
import { cardView } from './gre-card-view'
import type { GreTables } from './gre-tables'
import {
  deriveLegalActions,
  freeCastOfferKeys,
  passAction,
  selectManaAction,
} from './gre-legal-actions'
import { actionCostSuffix, inspectionActionTitle } from './gre-action-label'
import { applyGsmToTables, objectLabel, objectZoneType } from './gre-tables'
import { legalActionKey, type AbilityMeta, type CardMeta } from './gre-view-types'
import { cardsInZone, zoneCount } from './gre-zone-queries'
import {
  ActionType,
  AnnotationType,
  ManaColor,
  ZoneType,
  type Action,
  type AnnotationInfo,
} from '../generated/gre'

function emptyTables(): GreTables {
  return { objects: new Map(), zones: new Map(), players: new Map() }
}

test('Phasing keeps the same battlefield object visible without stale legal actions', () => {
  let tables = applyGsmToTables(emptyTables(), {
    zones: [
      { zoneId: 28, type: ZoneType.Battlefield, objectInstanceIds: [442, 443] },
      { zoneId: 12, type: ZoneType.Exile, ownerSeatId: 1, objectInstanceIds: [444] },
    ],
    gameObjects: [
      { instanceId: 442, grpId: 901, zoneId: 28, ownerSeatId: 1, controllerSeatId: 1 },
      { instanceId: 443, grpId: 902, zoneId: 28, ownerSeatId: 1, controllerSeatId: 1 },
      { instanceId: 444, grpId: 903, zoneId: 12, ownerSeatId: 1, controllerSeatId: 1 },
    ],
  })
  const actions = [442, 443, 444].map((instanceId) => ({
    actionType: ActionType.Activate,
    instanceId,
  }))
  tables = applyGsmToTables(tables, {
    gameObjects: [{ ...tables.objects.get(442), instanceId: 442, zoneId: 12 }],
  })
  expect(tables.zones.get(28)?.objectInstanceIds).toEqual([442, 443])
  expect(objectZoneType(442, tables)).toBe(ZoneType.Battlefield)
  const phased = cardsInZone(tables, ZoneType.Battlefield, 1, actions, new Map())
  expect(phased.map((card) => card.instanceId)).toEqual([442, 443])
  expect(phased[0]).toMatchObject({ phasedOut: true, playableActivation: false })
  expect(phased[1]).toMatchObject({ playableActivation: true })
  expect(phased[1]?.phasedOut).toBeUndefined()
  expect(cardsInZone(tables, ZoneType.Exile, 1, actions, new Map())[0]?.phasedOut).toBeUndefined()
  expect(deriveLegalActions(actions, tables, new Map()).map((action) => action.instanceId)).toEqual(
    [443, 444],
  )

  tables = applyGsmToTables(tables, {
    gameObjects: [{ ...tables.objects.get(442), instanceId: 442, zoneId: 28 }],
  })
  const returned = cardsInZone(tables, ZoneType.Battlefield, 1, actions, new Map())
  expect(returned.map((card) => card.instanceId)).toEqual([442, 443])
  expect(returned[0]?.phasedOut).toBeUndefined()
  expect(returned[0]?.playableActivation).toBe(true)
  expect(deriveLegalActions(actions, tables, new Map()).map((action) => action.instanceId)).toEqual(
    [442, 443, 444],
  )
})

test('Zone and action selectors expose stack count and labels', () => {
  const tables = applyGsmToTables(emptyTables(), {
    zones: [{ zoneId: 40, type: ZoneType.Stack, ownerSeatId: 0, objectInstanceIds: [300] }],
    gameObjects: [
      { instanceId: 300, grpId: 75446, zoneId: 40, ownerSeatId: 1, controllerSeatId: 1 },
    ],
  })
  const actions: Action[] = [
    { actionType: ActionType.Cast, instanceId: 300, shouldStop: true },
    { actionType: 5 },
  ]

  expect(zoneCount(tables, ZoneType.Stack, 0)).toBe(1)
  expect(
    deriveLegalActions(
      actions,
      tables,
      new Map([[75446, { grpId: 75446, name: 'Lightning Bolt' }]]),
    ),
  ).toEqual([
    {
      actionType: ActionType.Cast,
      instanceId: 300,
      grpId: 75446,
      facetId: 0,
      abilityGrpId: 0,
      uniqueAbilityId: 0,
      sourceId: 0,
      alternativeGrpId: 0,
      alternativeSourceZcid: 0,
      zoneType: ZoneType.Stack,
      hasAlternativeCost: false,
      cardName: 'Lightning Bolt',
      shouldStop: true,
      label: 'Cast Lightning Bolt',
    },
    {
      actionType: 5,
      instanceId: 0,
      grpId: 0,
      facetId: 0,
      abilityGrpId: 0,
      uniqueAbilityId: 0,
      sourceId: 0,
      alternativeGrpId: 0,
      alternativeSourceZcid: 0,
      zoneType: 0,
      hasAlternativeCost: false,
      cardName: '',
      shouldStop: false,
      label: 'Pass priority',
    },
  ])
})

test('Legal-action keys stay distinct across the shapes that share a card', () => {
  const tables = applyGsmToTables(emptyTables(), {
    zones: [
      { zoneId: 10, type: ZoneType.Hand, ownerSeatId: 1, objectInstanceIds: [100] },
      { zoneId: 20, type: ZoneType.Battlefield, ownerSeatId: 1, objectInstanceIds: [200] },
    ],
    gameObjects: [
      { instanceId: 100, grpId: 75446, zoneId: 10, ownerSeatId: 1, controllerSeatId: 1 },
      { instanceId: 200, grpId: 75556, zoneId: 20, ownerSeatId: 1, controllerSeatId: 1 },
    ],
  })

  // One instance can offer several actions at once: cast it normally, cast it
  // for an alternative cost, or activate either of its abilities. All of those
  // collapse to the same array position from one update to the next.
  const actions: Action[] = [
    { actionType: ActionType.Cast, instanceId: 100 },
    { actionType: ActionType.Cast, instanceId: 100, alternativeGrpId: 9001 },
    { actionType: ActionType.Cast, instanceId: 100, facetId: 1, uniqueAbilityId: 41 },
    { actionType: ActionType.Cast, instanceId: 100, facetId: 1, uniqueAbilityId: 42 },
    { actionType: ActionType.Activate, instanceId: 200, abilityGrpId: 1 },
    { actionType: ActionType.Activate, instanceId: 200, abilityGrpId: 2 },
    { actionType: ActionType.Play, instanceId: 200 },
    { actionType: 5 },
  ]

  const keys = deriveLegalActions(actions, tables, new Map()).map(legalActionKey)
  expect(new Set(keys).size).toBe(actions.length)
})

test('Zone selectors trust the zone listing over a stale object zoneId', () => {
  // leyline sends incomplete diffs: a zone's membership updates without a
  // matching GameObject.zoneId update. Here the stack drops the resolved
  // spell in its listing, but the object record (still carrying zoneId=40)
  // isn't re-sent. Zone-authoritative reads must trust the listing, not the
  // stale obj.zoneId — otherwise the spell "ghosts" back onto the stack.
  let tables = applyGsmToTables(emptyTables(), {
    zones: [{ zoneId: 40, type: ZoneType.Stack, ownerSeatId: 0, objectInstanceIds: [300] }],
    gameObjects: [
      { instanceId: 300, grpId: 75446, zoneId: 40, ownerSeatId: 1, controllerSeatId: 1 },
    ],
  })

  tables = applyGsmToTables(tables, {
    zones: [
      { zoneId: 30, type: ZoneType.Graveyard, ownerSeatId: 1, objectInstanceIds: [300] },
      { zoneId: 40, type: ZoneType.Stack, ownerSeatId: 0, objectInstanceIds: [] },
    ],
  })

  expect(zoneCount(tables, ZoneType.Stack, 1)).toBe(0)
  expect(zoneCount(tables, ZoneType.Graveyard, 1)).toBe(1)
  expect(cardsInZone(tables, ZoneType.Stack, 1, [], new Map())).toHaveLength(0)
  expect(cardsInZone(tables, ZoneType.Graveyard, 1, [], new Map())).toHaveLength(1)
  expect(
    deriveLegalActions([{ actionType: ActionType.Cast, instanceId: 300 }], tables, new Map())[0]
      ?.zoneType,
  ).toBe(ZoneType.Graveyard)
})

test('Action selectors expose alternate-cost cast actions', () => {
  const tables = applyGsmToTables(emptyTables(), {
    zones: [{ zoneId: 10, type: ZoneType.Hand, ownerSeatId: 1, objectInstanceIds: [101] }],
    gameObjects: [{ instanceId: 101, grpId: 123, zoneId: 10, ownerSeatId: 1, controllerSeatId: 1 }],
  })
  const actions: Action[] = [
    { actionType: ActionType.Cast, instanceId: 101, grpId: 123, alternativeGrpId: 456 },
  ]

  expect(
    deriveLegalActions(actions, tables, new Map([[123, { grpId: 123, name: 'Path of Peril' }]]))[0],
  ).toMatchObject({
    label: 'Cast Path of Peril (Alt cost)',
    hasAlternativeCost: true,
    alternativeGrpId: 456,
    zoneType: ZoneType.Hand,
  })
})

test('Action selectors use localized ability text and keep activation context', () => {
  const tables = applyGsmToTables(emptyTables(), {
    zones: [{ zoneId: 10, type: ZoneType.Graveyard, ownerSeatId: 1, objectInstanceIds: [101] }],
    gameObjects: [{ instanceId: 101, grpId: 123, zoneId: 10, ownerSeatId: 1, controllerSeatId: 1 }],
  })
  const metadata = new Map([
    [
      123,
      {
        grpId: 123,
        name: 'Memory Cycle',
        abilities: { 456: { text: 'Cycling {2}' } },
      },
    ],
  ])

  expect(
    deriveLegalActions(
      [
        {
          actionType: ActionType.Activate,
          instanceId: 101,
          abilityGrpId: 456,
          alternativeGrpId: 199,
        },
      ],
      tables,
      metadata,
    )[0]?.label,
  ).toBe('Memory Cycle — Cycling {2} (Escape) from graveyard')
})

test('Action selectors label copied abilities from the source catalog and preserve exact choices', () => {
  const tables = applyGsmToTables(emptyTables(), {
    zones: [{ zoneId: 10, type: ZoneType.Battlefield, objectInstanceIds: [101] }],
    gameObjects: [{ instanceId: 101, grpId: 123, zoneId: 10, ownerSeatId: 1, controllerSeatId: 1 }],
  })
  const metadata = new Map<number, CardMeta>([
    [
      789,
      {
        grpId: 789,
        name: 'Ability source',
        abilities: { 456: { text: 'Draw two cards.' }, 457: { text: 'Exile two cards.' } },
      },
    ],
    [
      123,
      { grpId: 123, name: 'Ability recipient', abilities: { 458: { text: 'Draw one card.' } } },
    ],
  ])
  const actions = deriveLegalActions(
    [
      { actionType: ActionType.Activate, instanceId: 101, abilityGrpId: 456, uniqueAbilityId: 54 },
      { actionType: ActionType.Activate, instanceId: 101, abilityGrpId: 457, uniqueAbilityId: 55 },
      { actionType: ActionType.Activate, instanceId: 101, abilityGrpId: 456, uniqueAbilityId: 56 },
    ],
    tables,
    metadata,
  )
  expect(actions.map((action) => action.label)).toEqual([
    'Ability recipient — Draw two cards.',
    'Ability recipient — Exile two cards.',
    'Ability recipient — Draw two cards.',
  ])
  expect(actions.map((action) => [action.abilityGrpId, action.uniqueAbilityId])).toEqual([
    [456, 54],
    [457, 55],
    [456, 56],
  ])
})

test('Action selectors label alternate-cost graveyard casts', () => {
  const tables = applyGsmToTables(emptyTables(), {
    zones: [{ zoneId: 30, type: ZoneType.Graveyard, ownerSeatId: 1, objectInstanceIds: [101] }],
    gameObjects: [{ instanceId: 101, grpId: 123, zoneId: 30, ownerSeatId: 1, controllerSeatId: 1 }],
  })
  const actions: Action[] = [
    { actionType: ActionType.Cast, instanceId: 101, grpId: 123, alternativeGrpId: 199 },
  ]

  expect(
    deriveLegalActions(
      actions,
      tables,
      new Map([[123, { grpId: 123, name: 'Glimpse of Freedom' }]]),
    )[0],
  ).toMatchObject({
    label: 'Cast Glimpse of Freedom (Escape) from graveyard',
    hasAlternativeCost: true,
    zoneType: ZoneType.Graveyard,
  })
})

test('Action selectors give special and unknown card actions player-facing labels', () => {
  const tables = applyGsmToTables(emptyTables(), {
    zones: [{ zoneId: 60, type: ZoneType.Exile, ownerSeatId: 1, objectInstanceIds: [101] }],
    gameObjects: [{ instanceId: 101, grpId: 123, zoneId: 60, ownerSeatId: 1, controllerSeatId: 1 }],
  })
  const actionTypes: ActionType[] = [
    ActionType.CastLeft,
    ActionType.CastRight,
    ActionType.CastAdventure,
    ActionType.CastMdfc,
    ActionType.PlayMdfc,
    ActionType.CastPrototype,
    ActionType.CastLeftRoom,
    ActionType.CastRightRoom,
    ActionType.CastOmen,
    99 as ActionType, // Outside the protocol: an unknown type must stay unlabelled.
  ]

  expect(
    deriveLegalActions(
      actionTypes.map((actionType): Action => ({ actionType, instanceId: 101 })),
      tables,
      new Map([[123, { grpId: 123, name: 'Branching Card' }]]),
    ).map((action) => action.label),
  ).toEqual([
    'Cast Branching Card (Left half) from exile',
    'Cast Branching Card (Right half) from exile',
    'Cast Branching Card (Adventure) from exile',
    'Cast Branching Card (MDFC) from exile',
    'Play Branching Card (MDFC) from exile',
    'Cast Branching Card (Prototype) from exile',
    'Cast Branching Card (Left Room) from exile',
    'Cast Branching Card (Right Room) from exile',
    'Cast Branching Card (Omen) from exile',
    'Use Branching Card from exile',
  ])
})

test('Room actions resolve their ordered face names and action costs', () => {
  const tables = applyGsmToTables(emptyTables(), {
    zones: [{ zoneId: 20, type: ZoneType.Battlefield, ownerSeatId: 0, objectInstanceIds: [101] }],
    gameObjects: [{ instanceId: 101, grpId: 900, zoneId: 20, ownerSeatId: 1, controllerSeatId: 1 }],
  })
  const meta = new Map([
    [
      900,
      {
        grpId: 900,
        name: 'Surgical Suite and Hospital Room',
        types: 'Enchantment',
        subtypes: 'Room',
        linkedFaceGrpIds: [901, 902],
      },
    ],
    [901, { grpId: 901, name: 'Surgical Suite', manaCost: '{1}{W}' }],
    [902, { grpId: 902, name: 'Hospital Room', manaCost: '{3}{W}' }],
  ])

  expect(
    deriveLegalActions(
      [
        {
          actionType: ActionType.CastLeftRoom,
          instanceId: 101,
          manaCost: [
            { color: [7], count: 1 },
            { color: [1], count: 1 },
          ],
        },
        {
          actionType: ActionType.CastRightRoom,
          instanceId: 101,
          manaCost: [
            { color: [7], count: 3 },
            { color: [1], count: 1 },
          ],
        },
      ],
      tables,
      meta,
    ),
  ).toMatchObject([
    {
      actionType: ActionType.CastLeftRoom,
      instanceId: 101,
      cardName: 'Surgical Suite',
      label: 'Cast Surgical Suite (Left Room)',
      manaCost: '{1}{W}',
    },
    {
      actionType: ActionType.CastRightRoom,
      instanceId: 101,
      cardName: 'Hospital Room',
      label: 'Cast Hospital Room (Right Room)',
      manaCost: '{3}{W}',
    },
  ])
})

test('regular Cast actions keep both offered split face names and costs', () => {
  const tables = applyGsmToTables(emptyTables(), {
    zones: [{ zoneId: 10, type: ZoneType.Hand, ownerSeatId: 1, objectInstanceIds: [101] }],
    gameObjects: [{ instanceId: 101, grpId: 900, zoneId: 10, ownerSeatId: 1, controllerSeatId: 1 }],
  })
  const meta = new Map([
    [900, { grpId: 900, name: 'Dead // Gone', types: 'Instant', linkedFaceGrpIds: [901, 902] }],
    [901, { grpId: 901, name: 'Dead', manaCost: '{R}' }],
    [902, { grpId: 902, name: 'Gone', manaCost: '{2}{R}' }],
  ])

  expect(
    deriveLegalActions(
      [
        {
          actionType: ActionType.Cast,
          instanceId: 101,
          grpId: 901,
          manaCost: [{ color: [4], count: 1 }],
        },
        {
          actionType: ActionType.Cast,
          instanceId: 101,
          grpId: 902,
          manaCost: [
            { color: [7], count: 2 },
            { color: [4], count: 1 },
          ],
        },
      ],
      tables,
      meta,
    ),
  ).toMatchObject([
    { cardName: 'Dead', label: 'Cast Dead', manaCost: '{R}' },
    { cardName: 'Gone', label: 'Cast Gone', manaCost: '{2}{R}' },
  ])
})

test('a cast with no engine mana requirement does not display its printed cost', () => {
  const tables = applyGsmToTables(emptyTables(), {
    zones: [{ zoneId: 10, type: ZoneType.Hand, ownerSeatId: 1, objectInstanceIds: [101] }],
    gameObjects: [{ instanceId: 101, grpId: 901, zoneId: 10, ownerSeatId: 1, controllerSeatId: 1 }],
  })
  const metadata = new Map([[901, { grpId: 901, name: 'Free Spell', manaCost: '{4}{R}' }]])

  expect(
    deriveLegalActions([{ actionType: ActionType.Cast, instanceId: 101 }], tables, metadata)[0],
  ).not.toHaveProperty('manaCost')
})

test('Action selectors expose cast and pass', () => {
  const tables = applyGsmToTables(emptyTables(), {
    zones: [{ zoneId: 10, type: ZoneType.Hand, ownerSeatId: 1, objectInstanceIds: [101] }],
    gameObjects: [
      { instanceId: 101, grpId: 75446, zoneId: 10, ownerSeatId: 1, controllerSeatId: 1 },
    ],
  })
  const actions: Action[] = [{ actionType: ActionType.Cast, instanceId: 101 }, { actionType: 5 }]

  const hand = cardsInZone(tables, ZoneType.Hand, 1, actions, new Map())
  expect(hand[0]?.playableSpell).toBe(true)
  expect(passAction(actions)).toEqual({ actionType: 5 })
})

test('missing metadata uses neutral labels while preserving exact identities', () => {
  const tables = applyGsmToTables(emptyTables(), {
    zones: [
      { zoneId: 20, type: ZoneType.Battlefield, ownerSeatId: 1, objectInstanceIds: [100, 101] },
    ],
    gameObjects: [
      { instanceId: 100, type: 1, grpId: 700, zoneId: 20, ownerSeatId: 1 },
      { instanceId: 101, type: 3, grpId: 701, zoneId: 20, ownerSeatId: 1 },
    ],
  })

  expect(objectLabel(100, tables, new Map())).toBe('Card')
  expect(objectLabel(101, tables, new Map())).toBe('Ability')
  expect(
    deriveLegalActions(
      [{ actionType: ActionType.Activate, instanceId: 100, abilityGrpId: 701 }],
      tables,
      new Map(),
    )[0],
  ).toMatchObject({
    instanceId: 100,
    grpId: 700,
    cardName: 'Card',
  })
  expect(
    cardsInZone(tables, ZoneType.Battlefield, 1, [], new Map()).map(
      ({ instanceId, grpId, name }) => ({
        instanceId,
        grpId,
        name,
      }),
    ),
  ).toEqual([
    { instanceId: 100, grpId: 700, name: 'Card' },
    { instanceId: 101, grpId: 701, name: 'Ability' },
  ])
})

test('mana alternatives have distinct exact actions while simultaneous output stays together', () => {
  const raw: Action = {
    actionType: ActionType.ActivateMana,
    instanceId: 100,
    manaPaymentOptions: [
      { mana: [{ color: 1, count: 2, srcInstanceId: 100 }] },
      { mana: [{ color: 2, count: 2, srcInstanceId: 100 }] },
    ],
    manaSelections: [
      { instanceId: 100, selectionCount: 1, options: [{ selectedColor: 1 }, { selectedColor: 2 }] },
    ],
  }
  const views = deriveLegalActions([raw], emptyTables(), new Map())
  expect(views.map((view) => view.label)).toEqual(['Use Card (White)', 'Use Card (Blue)'])
  expect(new Set(views.map(legalActionKey)).size).toBe(2)
  const simultaneous: Action = {
    ...raw,
    manaPaymentOptions: [
      {
        mana: [
          { color: 1, count: 1 },
          { color: 2, count: 1 },
        ],
      },
    ],
    manaSelections: [],
  }
  expect(deriveLegalActions([simultaneous], emptyTables(), new Map())).toHaveLength(1)
  expect(selectManaAction(simultaneous)).toBe(simultaneous)
  expect(selectManaAction(simultaneous, 2)).toBeNull()
  const multipleSelections: Action = {
    ...raw,
    manaSelections: [...raw.manaSelections!, ...raw.manaSelections!],
  }
  expect(deriveLegalActions([multipleSelections], emptyTables(), new Map())).toHaveLength(1)
  expect(selectManaAction(multipleSelections)).toBe(multipleSelections)
})

test('separate single-color mana offers keep exact identities and distinguish colors', () => {
  const actions = ([1, 2] as const).map((color): Action => ({
    actionType: ActionType.ActivateMana,
    instanceId: 100,
    grpId: 10,
    abilityGrpId: 1000 + color,
    uniqueAbilityId: 50,
    manaPaymentOptions: [{ mana: [{ color, count: 1, srcInstanceId: 100 }] }],
    manaSelections: [{ instanceId: 100, selectionCount: 1, options: [{ selectedColor: color }] }],
  }))
  const metadata = new Map([[10, { grpId: 10, name: 'Prairie Stream' }]])
  const original = structuredClone(actions)
  const views = deriveLegalActions(actions, emptyTables(), metadata)
  const withoutSelections = deriveLegalActions(
    actions.map((action) => ({ ...action, manaSelections: [] })),
    emptyTables(),
    metadata,
  )
  expect(views.map(legalActionKey)).toEqual(withoutSelections.map(legalActionKey))
  expect(views.map((view) => view.label)).toEqual([
    'Use Prairie Stream (White)',
    'Use Prairie Stream (Blue)',
  ])
  for (const [index, action] of actions.entries()) {
    const view = views[index]!
    expect(view).not.toHaveProperty('manaColor')
    expect(view).toMatchObject({
      actionType: action.actionType,
      instanceId: action.instanceId,
      abilityGrpId: action.abilityGrpId,
      uniqueAbilityId: action.uniqueAbilityId,
    })
    expect(selectManaAction(action, view.manaColor)).toBe(action)
  }
  expect(actions).toEqual(original)
  const meaningful = new Map([
    [10, { grpId: 10, name: 'Prairie Stream', abilities: { 1001: { text: 'Add {W}.' } } }],
  ])
  expect(deriveLegalActions(actions, emptyTables(), meaningful)[0]!.label).toBe(
    'Prairie Stream — Add {W}. (White)',
  )
})

test('printed mana costs follow the ability ID through reversed offers', () => {
  const meta = new Map<number, CardMeta>([
    [
      10,
      {
        grpId: 10,
        name: 'Heart of Ramos',
        abilities: {
          401: { text: 'Add {R}.', tapsSource: true },
          402: { text: 'Add {R}.', otherActivationCost: 'Sacrifice this permanent' },
        },
      },
    ],
  ])
  const permanent = { instanceId: 100, grpId: 10 }
  const activation = (abilityGrpId: number) =>
    cardView(
      permanent,
      [{ ...permanent, actionType: ActionType.ActivateMana, abilityGrpId }],
      meta,
      undefined,
      ZoneType.Battlefield,
    )
  expect(activation(401)?.tapForMana).toBe(true)
  expect(activation(402)?.tapForMana).toBeUndefined()
  const actions = [402, 401].map((abilityGrpId) => ({
    actionType: ActionType.ActivateMana,
    instanceId: 100,
    grpId: 10,
    abilityGrpId,
  }))
  const views = deriveLegalActions(actions, emptyTables(), meta)
  expect(views.map((a) => [a.abilityGrpId, a.label])).toEqual([
    [402, 'Heart of Ramos — Sacrifice this permanent: Add {R}.'],
    [401, 'Heart of Ramos — {T}: Add {R}.'],
  ])
  expect(views.map(({ manaEffectText }) => manaEffectText)).toEqual(['Add {R}.', 'Add {R}.'])
  expect(views.map(legalActionKey)).toEqual(
    deriveLegalActions(actions, emptyTables(), new Map()).map(legalActionKey),
  )
})

test('mana action labels retain ability text and the source-card fallback', () => {
  const actions: Action[] = [
    { actionType: ActionType.ActivateMana, instanceId: 100, grpId: 10, abilityGrpId: 401 },
    { actionType: ActionType.ActivateMana, instanceId: 100, grpId: 10, abilityGrpId: 402 },
  ]
  const metadata = new Map([
    [
      10,
      {
        grpId: 10,
        name: 'Nykthos, Shrine to Nyx',
        abilities: {
          401: { text: 'Add {C}.' },
          402: { text: 'Choose a color. Add mana equal to your devotion to that color.' },
        },
      },
    ],
  ])
  expect(deriveLegalActions(actions, emptyTables(), metadata).map((view) => view.label)).toEqual([
    'Nykthos, Shrine to Nyx — Add {C}.',
    'Nykthos, Shrine to Nyx — Choose a color. Add mana equal to your devotion to that color.',
  ])
  expect(
    deriveLegalActions(
      actions,
      emptyTables(),
      new Map([[10, { grpId: 10, name: 'Nykthos, Shrine to Nyx' }]]),
    )[0]!.label,
  ).toBe('Use Nykthos, Shrine to Nyx')
})

test('alternative casts use only the offered row, including grants and older metadata', () => {
  const metadata = new Map<number, CardMeta>([
    [
      101,
      {
        grpId: 101,
        name: 'Creature',
        abilities: {
          501: { text: '', baseId: 274 },
          502: { text: 'Pay 2 life.', keyword: 'Haste' },
        },
      },
    ],
    [102, { grpId: 102, abilities: { 503: { text: '', keyword: 'Evoke {4}' } } }],
  ])
  const cast = { actionType: ActionType.Cast, instanceId: 10, grpId: 101 }
  const actions = [
    cast,
    { ...cast, alternativeGrpId: 501 },
    { ...cast, alternativeGrpId: 503 },
    { ...cast, alternativeGrpId: 502, abilityGrpId: 501 },
    { ...cast, abilityGrpId: 170 },
    { ...cast, alternativeGrpId: 421 },
    { ...cast, alternativeGrpId: 149, abilityGrpId: 328 },
    { ...cast, alternativeGrpId: 149 },
    { ...cast, actionType: ActionType.Activate, abilityGrpId: 501 },
  ]
  const offers = deriveLegalActions(actions, emptyTables(), metadata)
  expect(offers.map(({ label, alternativeKeyword }) => [label, alternativeKeyword])).toEqual([
    ['Cast Creature', undefined],
    ['Cast Creature (Dash)', 'dash'],
    ['Cast Creature (Evoke {4})', 'unknown'],
    ['Cast Creature (Pay 2 life.)', 'unknown'],
    ['Cast Creature (Jump-start)', 'jump_start'],
    ['Cast Creature (Beam me up)', 'beam_me_up'],
    ['Cast Creature (Plot)', 'plot'],
    ['Cast Creature (Alt cost)', 'unknown'],
    ['Activate Creature', undefined],
  ])
  const unloaded = deriveLegalActions(actions, emptyTables(), new Map())
  expect(unloaded[1]?.alternativeKeyword).toBe('unknown')
  expect(offers.map(legalActionKey)).toEqual(unloaded.map(legalActionKey))
})

test('turning a face-down permanent up reads as that, with its cost and any keyword', () => {
  const tables = applyGsmToTables(emptyTables(), {
    zones: [{ zoneId: 28, type: ZoneType.Battlefield, objectInstanceIds: [201, 202] }],
    gameObjects: [
      {
        instanceId: 201,
        grpId: 901,
        zoneId: 28,
        ownerSeatId: 1,
        controllerSeatId: 1,
        isFacedown: true,
      },
      {
        instanceId: 202,
        grpId: 902,
        zoneId: 28,
        ownerSeatId: 1,
        controllerSeatId: 1,
        isFacedown: true,
      },
    ],
  })
  const cardMeta = new Map<number, CardMeta>([
    [901, { grpId: 901, name: 'Centaur Courser' }],
    [
      902,
      {
        grpId: 902,
        name: 'Hidden Beast',
        abilities: { 5001: { text: 'Morph {4}{G}', baseId: 37 } },
      },
    ],
  ])
  const actions: Action[] = [
    // Cloak: no keyword the player cast it with.
    {
      actionType: ActionType.SpecialTurnFaceUp,
      instanceId: 201,
      alternativeGrpId: 4000,
      manaCost: [
        { color: [ManaColor.Generic], count: 2 },
        { color: [ManaColor.Green], count: 1 },
      ],
    },
    {
      actionType: ActionType.SpecialTurnFaceUp,
      instanceId: 202,
      alternativeGrpId: 5001,
      manaCost: [
        { color: [ManaColor.Generic], count: 4 },
        { color: [ManaColor.Green], count: 1 },
      ],
    },
  ]
  const [cloaked, morph] = deriveLegalActions(actions, tables, cardMeta)
  expect(cloaked).toMatchObject({
    label: 'Turn Centaur Courser face up {2}{G}',
    manaCost: '{2}{G}',
  })
  expect(morph).toMatchObject({ label: 'Turn Hidden Beast face up {4}{G} (Morph)' })
  const megamorph = new Map(cardMeta)
  megamorph.set(902, { ...cardMeta.get(902)!, keywords: ['Megamorph'] })
  expect(deriveLegalActions([actions[1]!], tables, megamorph)[0]!.label).toBe(
    'Turn Hidden Beast face up {4}{G} (Megamorph)',
  )
  // The words state the cost, so the offer does not repeat it after them.
  expect(actionCostSuffix(cloaked!)).toBe('')
  // A face-down permanent the engine offers no turn-up for gets no action.
  expect(deriveLegalActions([actions[1]!], tables, cardMeta).map((a) => a.instanceId)).toEqual([
    202,
  ])
})

test('face-down offers share a cost ID but use the keyword of the offered card', () => {
  const faceDown = {
    actionType: ActionType.Cast,
    instanceId: 101,
    grpId: 77,
    alternativeGrpId: 307,
  }
  const project = (keywords: string[]) =>
    deriveLegalActions(
      [faceDown],
      emptyTables(),
      new Map([[77, { grpId: 77, name: 'Spell', keywords }]]),
    )[0]!
  const morph = project(['Morph'])
  const disguise = project(['Disguise'])
  expect(morph).toMatchObject({ label: 'Cast Spell (Morph)', alternativeKeyword: 'morph' })
  expect(disguise).toMatchObject({ label: 'Cast Spell (Disguise)', alternativeKeyword: 'disguise' })
  expect(legalActionKey(morph)).toEqual(legalActionKey(disguise))
  expect(project([]).alternativeKeyword).toBe('unknown')
  expect(project(['Morph', 'Disguise']).alternativeKeyword).toBe('unknown')
})

test("A cast offer carries the permanents the engine's automatic payment taps, once each", () => {
  const tables = applyGsmToTables(emptyTables(), {
    zones: [
      { zoneId: 31, type: ZoneType.Hand, ownerSeatId: 1, objectInstanceIds: [500] },
      { zoneId: 28, type: ZoneType.Battlefield, objectInstanceIds: [501, 502] },
    ],
    gameObjects: [500, 501, 502].map((instanceId) => ({
      instanceId,
      grpId: 900 + instanceId,
      zoneId: instanceId === 500 ? 31 : 28,
      ownerSeatId: 1,
      controllerSeatId: 1,
    })),
  })
  const [cast, play] = deriveLegalActions(
    [
      {
        actionType: ActionType.Cast,
        instanceId: 500,
        autoTapSolution: {
          autoTapActions: [{ instanceId: 502 }, { instanceId: 501 }, { instanceId: 502 }],
        },
      },
      { actionType: ActionType.Cast, instanceId: 501 },
    ],
    tables,
    new Map(),
  )
  expect(cast?.payWith).toEqual([502, 501])
  expect(play?.payWith).toBeUndefined()
})

test('a keyword that an effect gives a card is named, with the price of its own offer', () => {
  const metadata = new Map<number, CardMeta>([
    [
      90,
      {
        grpId: 90,
        name: 'Think Twice',
        abilities: { 500: { text: 'Flashback {2}{U}', baseId: 35, keyword: 'Flashback {2}{U}' } },
      },
    ],
  ])
  const granted = (affectedIds: number[], grpid: number): AnnotationInfo => ({
    type: [AnnotationType.DynamicAbility],
    affectedIds,
    details: [
      { key: 'grpid', valueInt32: [grpid] },
      { key: 'base_grpid', valueInt32: [35] },
    ],
  })
  const cast = (alternativeGrpId: number, generic: number): Action => ({
    actionType: ActionType.Cast,
    instanceId: 10,
    grpId: 90,
    alternativeGrpId,
    manaCost: [
      { color: [ManaColor.Generic], count: generic },
      { color: [ManaColor.Blue], count: 1 },
    ],
  })
  const actions = [cast(500, 2), cast(1000001, 1)]
  const offers = deriveLegalActions(actions, emptyTables(), metadata, [granted([10], 1000001)])
  expect(offers).toMatchObject([
    { keyword: 'Flashback', manaCost: '{2}{U}', label: 'Cast Think Twice (Flashback)' },
    { keyword: 'Flashback', manaCost: '{1}{U}', label: 'Cast Think Twice (Flashback)' },
  ])
  expect(offers.map(legalActionKey)).toEqual(
    deriveLegalActions(actions, emptyTables(), metadata).map(legalActionKey),
  )
  // A row for another card or another ability says nothing about this offer.
  for (const row of [granted([11], 1000001), granted([10], 1000002)]) {
    const [, other] = deriveLegalActions(actions, emptyTables(), metadata, [row])
    expect(other?.keyword).toBeUndefined()
    expect(other?.label).toBe('Cast Think Twice (Alt cost)')
  }
})

test('a granted cast keyword uses its title even without a base ID', () => {
  const ability = {
    text: 'Return a tapped creature you control to its owner’s hand.',
    keyword: 'Web-slinging {G}{W}{U}',
    keywordTitle: 'Web-slinging',
  }
  const [offer] = deriveLegalActions(
    [{ actionType: ActionType.Cast, instanceId: 10, grpId: 90, alternativeGrpId: 500 }],
    emptyTables(),
    new Map([
      [90, { grpId: 90, name: 'Creature' }],
      [91, { grpId: 91, name: 'Amazing Spider-Man', abilities: { 500: ability } }],
    ]),
  )
  expect(offer).toMatchObject({
    label: 'Cast Creature (Web-slinging)',
    alternativeKeyword: 'web_slinging',
  })
})

test('a cast keyword keeps its name when the cost-free title includes an amount', () => {
  const [offer] = deriveLegalActions(
    [{ actionType: ActionType.Cast, instanceId: 10, grpId: 90, alternativeGrpId: 500 }],
    emptyTables(),
    new Map([
      [
        90,
        {
          grpId: 90,
          name: 'Ruinous Path',
          abilities: {
            500: {
              text: 'Put four +1/+1 counters on target land you control and animate it.',
              keyword: 'Awaken',
              keywordTitle: 'Awaken 4',
            },
          },
        },
      ],
    ]),
  )
  expect(offer).toMatchObject({
    label: 'Cast Ruinous Path (Awaken)',
    alternativeKeyword: 'awaken',
  })
})

test('older cast grants with a combined description preserve the whole text', () => {
  const ability = { text: 'Flashback {2}{U}', keyword: 'Flashback {2}{U}' }
  const [offer] = deriveLegalActions(
    [{ actionType: ActionType.Cast, instanceId: 10, grpId: 90, alternativeGrpId: 500 }],
    emptyTables(),
    new Map([[90, { grpId: 90, name: 'Think Twice', abilities: { 500: ability } }]]),
  )
  expect(offer?.keyword).toBeUndefined()
  expect(offer?.abilityText).toBe(ability.text)
})

test('a cast that a permanent allows names the permanent and what it allows', () => {
  const text = 'You may cast spells from your hand without paying their mana costs.'
  const metadata = new Map<number, CardMeta>([
    [90, { grpId: 90, name: 'Shock' }],
    [91, { grpId: 91, name: 'Omniscience', abilities: { 700: { text } } }],
    [92, { grpId: 92, name: 'Other Grantor', abilities: { 700: { text } } }],
    [93, { grpId: 93, name: 'Bystander' }],
  ])
  const free: Action = {
    actionType: ActionType.Cast,
    instanceId: 10,
    grpId: 90,
    alternativeGrpId: 149,
    abilityGrpId: 700,
  }
  const offer = (inPlay: number[], action = free) => {
    const ids = inPlay.map((_, index) => 20 + index)
    const tables = applyGsmToTables(emptyTables(), {
      zones: [{ zoneId: 28, type: ZoneType.Battlefield, objectInstanceIds: ids }],
      gameObjects: ids.map((instanceId, index) => ({
        instanceId,
        grpId: inPlay[index]!,
        zoneId: 28,
        ownerSeatId: 1,
        controllerSeatId: 1,
      })),
    })
    return deriveLegalActions([action], tables, metadata)[0]!
  }
  for (const inPlay of [[91], [93, 91, 91]]) {
    expect(offer(inPlay)).toMatchObject({
      grantedBy: 'Omniscience',
      abilityText: text,
      label: 'Cast Shock (Omniscience)',
    })
  }
  // The engine's own answer decides between two.
  expect(offer([91, 92], { ...free, sourceId: 21 }).grantedBy).toBe('Other Grantor')
  for (const unclear of [offer([91, 92]), offer([91, 92], { ...free, sourceId: 10 }), offer([])]) {
    expect(unclear.grantedBy).toBeUndefined()
    expect(unclear.abilityText).toBe(text)
  }
  // No mana cost alone gives no reason: this may be a {0} spell.
  const plain = offer([91], { ...free, alternativeGrpId: 0, abilityGrpId: 0 })
  expect(plain).toMatchObject({ label: 'Cast Shock' })
  expect(plain.grantedBy).toBeUndefined()
  expect(plain.abilityText).toBeUndefined()
})

test('a printed keyword title pairs with the current mana fee once', () => {
  const offer = (ability: AbilityMeta, ...manaCost: NonNullable<Action['manaCost']>) => {
    const action: Action = {
      actionType: ActionType.Activate,
      instanceId: 10,
      grpId: 90,
      abilityGrpId: 1,
      manaCost,
    }
    return deriveLegalActions(
      [action],
      emptyTables(),
      new Map([[90, { grpId: 90, name: 'Card', abilities: { 1: ability } }]]),
    )[0]!
  }
  const reinforce = {
    text: 'Reinforce 2—{2}{W}',
    keyword: 'Reinforce',
    keywordTitle: 'Reinforce 2',
  }
  const discount = offer(reinforce, { color: [ManaColor.White], count: 1 })
  expect(discount.label).toBe('Card — Reinforce 2 {W}')
  expect(discount.activationDescription).toBe(reinforce.text)
  expect(actionCostSuffix(discount)).toBe('')
  expect(offer(reinforce).label).toBe('Card — Reinforce 2')
  const noMetadata = offer(
    { text: 'Equip {3}', keyword: 'Equip' },
    { color: [ManaColor.Generic], count: 3 },
  )
  expect(noMetadata.abilityText).toBe('Equip {3}')
  expect(actionCostSuffix(noMetadata)).toBe('{3}')
  expect(legalActionKey(discount)).toBe(legalActionKey(noMetadata))
})

test('inspection uses ability words unless the offer names a known player-facing keyword', () => {
  const text = 'Return target artifact to its owner’s hand.'
  const meta = new Map<number, CardMeta>([
    [
      90,
      {
        grpId: 90,
        name: 'Land',
        rulesText: 'Channel — {3}{U}, Discard this card: ' + text,
        abilities: { 1: { text, keyword: 'Channel' }, 2: { text } },
      },
    ],
  ])
  const action: Action = {
    actionType: ActionType.Activate,
    instanceId: 10,
    grpId: 90,
    manaCost: [
      { color: [ManaColor.Generic], count: 2 },
      { color: [ManaColor.Blue], count: 1 },
    ],
  }
  const offers = deriveLegalActions(
    [1, 2].map((abilityGrpId) => ({ ...action, abilityGrpId })),
    emptyTables(),
    meta,
  )
  expect(offers.map(inspectionActionTitle)).toEqual(['Channel', text])
  expect(
    inspectionActionTitle({
      ...offers[0]!,
      activationKeyword: 'TypeCycling',
      abilityText: 'Mountaincycling {2}',
    }),
  ).toBe('Mountaincycling {2}')
  expect(offers.map(({ manaCost }) => manaCost)).toEqual(['{2}{U}', '{2}{U}'])
  expect(new Set(offers.map(legalActionKey)).size).toEqual(2)
})

test('a cast by a keyword that only its ability row names shows that keyword', () => {
  const metadata = new Map<number, CardMeta>([
    [
      90,
      {
        grpId: 90,
        name: 'Boon Satyr',
        abilities: { 1: { text: 'Bestow {3}{G}{G}', keyword: 'Bestow' } },
      },
    ],
  ])
  const bestow = { actionType: ActionType.Cast, instanceId: 10, grpId: 90, alternativeGrpId: 1 }
  const [offer] = deriveLegalActions([bestow], emptyTables(), metadata)
  expect(offer).toMatchObject({ keyword: 'Bestow', label: 'Cast Boon Satyr (Bestow)' })
  expect(offer?.abilityText).toBeUndefined()
})

test('a free cast offered while an effect resolves is told apart from a response window', () => {
  const freeCast: Action = { actionType: ActionType.Cast, instanceId: 7, alternativeGrpId: 149 }
  const paid: Action = {
    actionType: ActionType.Cast,
    instanceId: 8,
    manaCost: [{ color: [4], count: 1 }],
  }
  const pass: Action = { actionType: ActionType.Pass }
  const offered = deriveLegalActions([freeCast, paid, pass], emptyTables(), new Map())
  const freeKey = legalActionKey(offered[0]!)
  for (const promptId of [1134, 7445, 8369, 13194]) {
    // Only the cast that costs no mana is the offer.
    expect(freeCastOfferKeys(offered, promptId)).toEqual([freeKey])
  }
  // The ordinary priority window: the same actions with another question.
  expect(freeCastOfferKeys(offered, 2)).toEqual([])
  expect(freeCastOfferKeys(offered, 0)).toEqual([])
})
