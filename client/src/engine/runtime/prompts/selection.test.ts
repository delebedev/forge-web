import { PROMPT_IDS } from '@engine/generated/prompt-catalog'
import { promptInstruction, promptHeading } from '@engine/state/gre-prompt-view'
import { viewFor } from '../../testing/prompt-test-harness'
import { expect, test } from 'bun:test'
import { GreDispatch } from '../gre-dispatch'
import {
  dispatchHost,
  bindingFor,
  encodedPromptHarness,
  decodeGre,
  promptHarness,
} from '@engine/testing/prompt-test-harness'
import {
  AllowCancel,
  type ClientToGREMessage,
  type GREToClientMessage,
  GREMessageType,
  EffectCostType,
  GameObjectType,
  IdType,
  OptionContext,
  ParameterType,
  SelectionContext,
  SelectionListType,
  type SelectNReq,
  StaticList,
  Visibility,
  ZoneType,
} from '@engine/generated/gre'
import type { GreTables, Zone } from '@engine/state/gre-tables'
import type { CardMeta } from '@engine/state/gre-view-types'
test('open static SelectN uses its domain and submits zero-valued choices', async () => {
  const sent: { type: string; payload: ClientToGREMessage }[] = []
  const dispatch = new GreDispatch(
    dispatchHost({
      sendGreResponse: (type, payload) => {
        sent.push({ type, payload })
        return Promise.resolve(true)
      },
    }),
  )
  dispatch.applyFamilyRequest({
    type: 22,
    msgId: 44,
    selectNReq: { minSel: 1, maxSel: 1, listType: 1, staticList: 14, ids: [] },
  })

  expect(viewFor(dispatch, 'selectN').selectNCandidates).toMatchObject([
    { instanceId: 0, name: 'Even', staticChoice: true },
    { instanceId: 1, name: 'Odd', staticChoice: true },
  ])
  bindingFor(dispatch, 'selectN').controls.toggle(
    viewFor(dispatch, 'selectN').selectNCandidates![0]!,
  )
  await bindingFor(dispatch, 'selectN').controls.submit()

  expect(sent).toEqual([
    {
      type: 'SelectNresp',
      payload: { gameStateId: 1, respId: 44, selectNResp: { ids: [0] } },
    },
  ])
})

test('a discard is named as a discard, with its count', () => {
  const heading = (minSel: number, maxSel: number) => {
    const dispatch = new GreDispatch(dispatchHost({}))
    dispatch.applyFamilyRequest({
      type: 22,
      msgId: 70,
      selectNReq: { minSel, maxSel, context: 1, listType: 2, idType: 1, ids: [301, 302, 303] },
    })
    return promptHeading(viewFor(dispatch, 'selectN'))
  }

  expect(heading(1, 1)).toBe('Discard a card')
  expect(heading(2, 2)).toBe('Discard 2 cards')
  expect(heading(0, 2)).toBe('Discard up to 2 cards')
  expect(heading(0, 1)).toBe('Discard up to one card')
})

const learn = (
  promptId: number,
  ids: number[],
  allowCancel: AllowCancel = AllowCancel.Continue,
): GREToClientMessage => ({
  type: 22,
  msgId: 71,
  allowCancel,
  prompt: { promptId },
  selectNReq: { ids, minSel: 1, maxSel: 1, listType: 2, idType: 1 },
})

test('learning says what each card does and lets the player do neither', async () => {
  for (const [promptId, ids, heading, outcomes, decline] of [
    [
      147,
      [101, 102],
      'Take a Lesson, or discard a card to draw a card?',
      ['Take Lesson', 'Discard to draw'],
      'Do neither',
    ],
    [148, [101], 'Take a Lesson?', ['Take Lesson'], "Don't take a Lesson"],
    [149, [102], 'Discard a card to draw a card?', ['Discard to draw'], "Don't discard"],
  ] as const) {
    const host = encodedPromptHarness()
    host.tables.zones.set(8, {
      zoneId: 8,
      type: ZoneType.Sideboard,
      ownerSeatId: 1,
      objectInstanceIds: [101],
    })
    host.tables.zones.set(9, {
      zoneId: 9,
      type: ZoneType.Hand,
      ownerSeatId: 1,
      objectInstanceIds: [102],
    })
    host.tables.objects.set(101, { instanceId: 101, grpId: 201, zoneId: 8 })
    host.tables.objects.set(102, { instanceId: 102, grpId: 202, zoneId: 9 })
    host.owner.applyFamilyRequest(learn(promptId, [...ids]))
    const view = viewFor(host.owner, 'selectN')
    expect(promptHeading(view)).toBe(heading)
    expect(view.selectNCandidates.map(({ outcome }) => outcome)).toEqual([...outcomes])
    if (decline === "Don't discard") {
      expect(promptInstruction(view)).toBe('You may discard a card. If you do, draw a card.')
    }
    expect(view).toMatchObject({ minSelect: 0, canSubmit: true, declineLabel: decline })
    expect(await bindingFor(host.owner, 'selectN').controls.submit()).toBe(true)
    expect(await decodeGre(host.sent[0])).toMatchObject({ respId: 71, selectNResp: {} })
  }
})

test('a pick of one can be declined only when the request lets the player continue', async () => {
  for (const [allowCancel, declinable] of [
    [AllowCancel.Continue, true],
    [AllowCancel.No, false],
  ] as const) {
    const host = encodedPromptHarness()
    host.owner.applyFamilyRequest(learn(0, [101], allowCancel))
    expect(viewFor(host.owner, 'selectN').canSubmit).toBe(declinable)
    expect(await bindingFor(host.owner, 'selectN').controls.submit()).toBe(declinable)
    expect(host.sent).toHaveLength(declinable ? 1 : 0)
  }
})

test('Venture chooses catalog dungeon and room IDs through the existing SelectN response', async () => {
  const sent: ClientToGREMessage[] = []
  const meta = new Map<number, CardMeta>([
    [
      78769,
      {
        grpId: 78769,
        name: 'Lost Mine of Phandelver',
        abilities: {
          146074: { text: 'Goblin Lair — Create a Goblin token.' },
        },
      },
    ],
  ])
  const dispatch = new GreDispatch(
    dispatchHost({
      cardMeta: () => meta,
      sendGreResponse: (_type, payload) => {
        sent.push(payload)
        return Promise.resolve(true)
      },
    }),
  )
  dispatch.applyFamilyRequest({
    type: 22,
    msgId: 50,
    selectNReq: {
      minSel: 1,
      maxSel: 1,
      listType: 2,
      idType: 4,
      ids: [78769],
    },
  })
  expect(viewFor(dispatch, 'selectN').selectNCandidates).toMatchObject([
    { instanceId: 78769, grpId: 78769, name: 'Lost Mine of Phandelver', staticChoice: true },
  ])
  bindingFor(dispatch, 'selectN').controls.toggle(
    viewFor(dispatch, 'selectN').selectNCandidates![0]!,
  )
  await bindingFor(dispatch, 'selectN').controls.submit()
  dispatch.applyFamilyRequest({
    type: 22,
    msgId: 51,
    selectNReq: {
      minSel: 1,
      maxSel: 1,
      listType: 2,
      idType: 5,
      ids: [146074],
    },
  })
  expect(viewFor(dispatch, 'selectN').selectNCandidates).toMatchObject([
    { instanceId: 146074, grpId: 0, name: 'Goblin Lair', staticChoice: true },
  ])
  bindingFor(dispatch, 'selectN').controls.toggle(
    viewFor(dispatch, 'selectN').selectNCandidates![0]!,
  )
  await bindingFor(dispatch, 'selectN').controls.submit()
  expect(sent).toEqual([
    { gameStateId: 1, respId: 50, selectNResp: { ids: [78769] } },
    { gameStateId: 1, respId: 51, selectNResp: { ids: [146074] } },
  ])
})

test('a zone choice names each zone and its owner, and submits the chosen zone IDs', async () => {
  const sent: ClientToGREMessage[] = []
  const zone = (zoneId: number, type: ZoneType, ownerSeatId: number): [number, Zone] => [
    zoneId,
    { zoneId, type, ownerSeatId, objectInstanceIds: [] },
  ]
  const tables: GreTables = {
    objects: new Map(),
    zones: new Map([
      zone(31, ZoneType.Hand, 1),
      zone(32, ZoneType.Library, 1),
      zone(33, ZoneType.Graveyard, 1),
      zone(37, ZoneType.Graveyard, 2),
    ]),
    players: new Map(),
  }
  const dispatch = new GreDispatch(
    dispatchHost({
      tables: () => tables,
      sendGreResponse: (_type, payload) => {
        sent.push(payload)
        return Promise.resolve(true)
      },
    }),
  )
  const request = (msgId: number, minSel: number): GREToClientMessage => ({
    type: 22,
    msgId,
    prompt: { promptId: 111, parameters: [{ parameterName: 'CardId', type: 5, numberValue: 400 }] },
    selectNReq: { minSel, maxSel: 4, listType: 2, idType: 3, ids: [32, 33, 31, 37] },
  })

  dispatch.applyFamilyRequest(request(60, 0))
  const view = viewFor(dispatch, 'selectN')
  expect(promptHeading(view)).toBe('Choose zones to search')
  expect(view.declineLabel).toBe("Don't search")
  expect(
    view.selectNCandidates.map(({ instanceId, name, staticChoice }) => ({
      instanceId,
      name,
      staticChoice,
    })),
  ).toEqual([
    { instanceId: 32, name: 'Library', staticChoice: true },
    { instanceId: 33, name: 'Graveyard', staticChoice: true },
    { instanceId: 31, name: 'Hand', staticChoice: true },
    { instanceId: 37, name: "Opponent's graveyard", staticChoice: true },
  ])
  expect(view.canSubmit).toBe(true)
  await bindingFor(dispatch, 'selectN').controls.submit()

  dispatch.applyFamilyRequest(request(61, 1))
  expect(viewFor(dispatch, 'selectN').canSubmit).toBe(false)
  bindingFor(dispatch, 'selectN').controls.toggle(
    viewFor(dispatch, 'selectN').selectNCandidates[1]!,
  )
  await bindingFor(dispatch, 'selectN').controls.submit()

  expect(sent).toEqual([
    { gameStateId: 1, respId: 60, selectNResp: { ids: [] } },
    { gameStateId: 1, respId: 61, selectNResp: { ids: [33] } },
  ])
})

test('a trigger order names each pending ability by its source, sends one pick, or lets the game order them', async () => {
  const sent: ClientToGREMessage[] = []
  const tables: GreTables = {
    objects: new Map([
      [300, { instanceId: 300, type: 1, grpId: 900 }],
      [301, { instanceId: 301, type: 1, grpId: 901 }],
      [320, { instanceId: 320, type: GameObjectType.Ability, grpId: 9001, parentId: 300 }],
      [321, { instanceId: 321, type: GameObjectType.Ability, grpId: 9002, parentId: 300 }],
      [322, { instanceId: 322, type: GameObjectType.Ability, grpId: 9003, parentId: 301 }],
      [302, { instanceId: 302, type: GameObjectType.Emblem, grpId: 5, objectSourceGrpId: 902 }],
      [
        323,
        {
          instanceId: 323,
          type: GameObjectType.Ability,
          grpId: 9004,
          parentId: 302,
          objectSourceGrpId: 2,
        },
      ],
    ]),
    zones: new Map(),
    players: new Map(),
  }
  const cardMeta = new Map<number, CardMeta>([
    [
      900,
      {
        grpId: 900,
        name: 'Hero of Bladehold',
        abilities: {
          9001: { text: 'Battle cry' },
          9002: { text: 'Whenever this creature attacks, create two 1/1 Soldier tokens.' },
        },
      },
    ],
    [901, { grpId: 901, name: 'Soul Warden' }],
    [902, { grpId: 902, name: 'Sephiroth', abilities: { 9004: { text: 'Emblem trigger' } } }],
  ])
  const dispatch = new GreDispatch(
    dispatchHost({
      tables: () => tables,
      cardMeta: () => cardMeta,
      sendGreResponse: (_type, payload) => {
        sent.push(payload)
        return Promise.resolve(true)
      },
    }),
  )
  const request = (msgId: number, ids: number[]): GREToClientMessage => ({
    type: 22,
    msgId,
    prompt: { promptId: 23 },
    selectNReq: {
      context: 4,
      optionContext: 3,
      listType: 2,
      idType: 1,
      minSel: 1,
      maxSel: ids.length,
      ids,
    },
  })

  dispatch.applyFamilyRequest(request(70, [320, 321, 322, 323]))
  const view = viewFor(dispatch, 'selectN')
  expect(promptHeading(view)).toBe('Order your triggered abilities')
  expect(promptInstruction(view)).toBe(
    'Choose the ability to put on the stack next. It resolves after the abilities still to be ordered.',
  )
  expect(view.automaticAction).toBe('Let the game order them')
  expect(view.selectNCandidates.map(({ instanceId, name }) => ({ instanceId, name }))).toEqual([
    { instanceId: 320, name: 'Hero of Bladehold — Battle cry' },
    {
      instanceId: 321,
      name: 'Hero of Bladehold — Whenever this creature attacks, create two 1/1 Soldier tokens.',
    },
    { instanceId: 322, name: 'Soul Warden' },
    { instanceId: 323, name: 'Sephiroth — Emblem trigger' },
  ])
  expect(view.canSubmit).toBe(false)
  const binding = bindingFor(dispatch, 'selectN')
  binding.controls.toggle(view.selectNCandidates[0]!)
  binding.controls.toggle(viewFor(dispatch, 'selectN').selectNCandidates[1]!)
  expect(
    viewFor(dispatch, 'selectN')
      .selectNCandidates.filter((candidate) => candidate.selected)
      .map((candidate) => candidate.instanceId),
  ).toEqual([321])
  await bindingFor(dispatch, 'selectN').controls.submit()

  dispatch.applyFamilyRequest(request(71, [320, 322]))
  await bindingFor(dispatch, 'selectN').controls.automatic!()

  expect(sent).toEqual([
    { gameStateId: 1, respId: 70, selectNResp: { ids: [321] } },
    { gameStateId: 1, respId: 71, selectNResp: { ids: [0], useArbitrary: 2 } },
  ])
})

test('explicit static SelectN ids keep their subtype and color domains', () => {
  const dispatch = new GreDispatch(dispatchHost())
  dispatch.applyFamilyRequest({
    type: 22,
    msgId: 45,
    selectNReq: { minSel: 1, maxSel: 1, listType: 3, staticList: 5, ids: [34, 39] },
  })
  expect(
    viewFor(dispatch, 'selectN').selectNCandidates?.map(({ instanceId, name }) => ({
      instanceId,
      name,
    })),
  ).toEqual([
    { instanceId: 34, name: 'Goblin' },
    { instanceId: 39, name: 'Human' },
  ])

  dispatch.applyFamilyRequest({
    type: 22,
    msgId: 46,
    selectNReq: { minSel: 1, maxSel: 1, listType: 3, staticList: 6, ids: [4] },
  })
  expect(viewFor(dispatch, 'selectN').selectNCandidates).toMatchObject([
    { instanceId: 4, name: 'Red' },
  ])
})

test('static SelectN rejects candidates retained from a replaced subset', async () => {
  const sent: ClientToGREMessage[] = []
  const dispatch = new GreDispatch(
    dispatchHost({
      sendGreResponse: (_type, payload) => {
        sent.push(payload)
        return Promise.resolve(true)
      },
    }),
  )
  dispatch.applyFamilyRequest({
    type: 22,
    msgId: 45,
    selectNReq: { minSel: 1, maxSel: 1, listType: 3, staticList: 5, ids: [34] },
  })
  const stale = viewFor(dispatch, 'selectN').selectNCandidates![0]!
  dispatch.applyFamilyRequest({
    type: 22,
    msgId: 46,
    selectNReq: { minSel: 1, maxSel: 1, listType: 3, staticList: 6, ids: [4] },
  })

  bindingFor(dispatch, 'selectN').controls.toggle(stale)
  await bindingFor(dispatch, 'selectN').controls.submit()

  expect(dispatch.prompt).toMatchObject({
    canSubmit: false,
    selectNCandidates: [{ instanceId: 4, selected: false }],
  })
  expect(sent).toHaveLength(0)
})

test('resolution selections name the consequence of confirming the offered cards', async () => {
  const cases = [
    {
      promptId: 72,
      sourceId: 15168,
      picks: [102],
      heading: 'Choose the legendary permanent to keep',
      instruction: '1 of 1 permanent selected. The others leave the battlefield.',
      outcome: 'Keep',
    },
    {
      promptId: 180,
      sourceId: 300,
      picks: [102, 101],
      heading: 'Choose permanents to sacrifice',
      instruction: '2 of 2 permanents selected.',
      outcome: 'Sacrifice',
    },
    {
      promptId: 2035,
      sourceId: 300,
      picks: [102, 101],
      heading: 'Put cards into your library',
      instruction: '2 of 2 cards selected. Order them next.',
      outcome: 'Order cards',
    },
    {
      promptId: 1965,
      sourceId: 300,
      picks: [102],
      heading: 'Choose a card for the battlefield',
      instruction: '1 of 1 card selected. The rest go to your hand.',
      outcome: 'Put onto battlefield',
    },
  ]
  for (const { promptId, sourceId, picks, heading, instruction, outcome } of cases) {
    const host = encodedPromptHarness()
    host.tables.objects.set(300, { instanceId: 300, grpId: 600 })
    // The legend rule's reserved source value does not name a card.
    host.tables.objects.set(15168, { instanceId: 15168, grpId: 600 })
    host.cardMeta.set(600, { grpId: 600, name: 'Spell source' })
    host.owner.applyFamilyRequest({
      type: GREMessageType.SelectNreq,
      msgId: 10,
      prompt: { promptId },
      selectNReq: {
        sourceId,
        listType: 2,
        idType: 1,
        minSel: picks.length,
        maxSel: picks.length,
        ids: [101, 102],
      },
    })
    const bound = bindingFor(host.owner, 'selectN')
    expect(promptHeading(bound.view)).toBe(heading)
    expect(bound.view.source?.name).toBe(promptId === 72 ? undefined : 'Spell source')
    expect(bound.view.submitLabel).toBe(outcome)
    expect(bound.view.canSubmit).toBe(false)
    for (const id of picks) {
      bound.controls.toggle(
        bound.view.selectNCandidates.find((candidate) => candidate.instanceId === id)!,
      )
    }
    expect(promptInstruction(viewFor(host.owner, 'selectN'))).toBe(instruction)
    expect(await bound.controls.submit()).toBe(true)
    expect(await decodeGre(host.sent[0])).toMatchObject({ selectNResp: { ids: picks } })
  }
})

test('sacrifice payments name the card for the asking ability from the outer CardId', () => {
  const host = promptHarness()
  host.tables.objects.set(300, { instanceId: 300, grpId: 600 })
  host.tables.objects.set(301, {
    instanceId: 301,
    type: GameObjectType.Ability,
    parentId: 300,
  })
  host.tables.objects.set(302, {
    instanceId: 302,
    grpId: 601,
    visibility: Visibility.Hidden,
  })
  host.cardMeta.set(600, { grpId: 600, name: 'Ashnod’s Altar' })
  host.cardMeta.set(601, { grpId: 601, name: 'Hidden source' })
  const apply = (msgId: number, sourceId: number) =>
    host.owner.applyFamilyRequest({
      type: GREMessageType.PayCostsReq,
      msgId,
      allowCancel: AllowCancel.Abort,
      prompt: {
        promptId: 1029,
        parameters: [
          { parameterName: 'CardId', type: ParameterType.Number, numberValue: sourceId },
        ],
      },
      payCostsReq: {
        effectCostReq: {
          effectCostType: EffectCostType.Select,
          costSelection: { ids: [101, 102], weights: [1, 1], minSel: 1, maxSel: 1 },
        },
      },
    })
  apply(10, 301)
  const bound = bindingFor(host.owner, 'selectN')
  expect(bound.view).toMatchObject({
    message: 'Sacrifice a permanent to pay the cost',
    instruction: '0 of 1 permanent selected.',
    source: { instanceId: 300, name: 'Ashnod’s Altar' },
    sourceAbilityId: 301,
    payingCost: true,
    submitLabel: 'Sacrifice',
  })
  apply(11, 302)
  expect(viewFor(host.owner, 'selectN').source).toBeUndefined()
})

test('an open color choice uses the color list even when a color ID matches a card', async () => {
  const host = encodedPromptHarness()
  host.tables.objects.set(4, { instanceId: 4, grpId: 600, type: GameObjectType.Card })
  host.cardMeta.set(600, { grpId: 600, name: 'Plains' })
  host.owner.applyFamilyRequest({
    type: GREMessageType.SelectNreq,
    prompt: { promptId: 118 },
    selectNReq: { minSel: 1, maxSel: 1, listType: 1, staticList: StaticList.Colors },
  })
  const view = viewFor(host.owner, 'selectN')
  expect(promptHeading(view)).toBe('Choose a color')
  expect(promptInstruction(view)).toBe('0 of 1 color selected.')
  const red = view.selectNCandidates[3]!
  expect(red).toMatchObject({ instanceId: 4, name: 'Red', staticChoice: true })
  const bound = bindingFor(host.owner, 'selectN')
  expect(bound.controls.toggle(red)).toBe(true)
  expect(await bound.controls.submit()).toBe(true)
  expect(await decodeGre(host.sent[0])).toMatchObject({ selectNResp: { ids: [4] } })
})

test('weighted cost selection validates the aligned candidate total', async () => {
  const sent: { type: string; payload: ClientToGREMessage }[] = []
  const tables: GreTables = {
    objects: new Map([
      [101, { instanceId: 101, grpId: 201 }],
      [102, { instanceId: 102, grpId: 202 }],
    ]),
    zones: new Map(),
    players: new Map(),
  }
  const dispatch = new GreDispatch(
    dispatchHost({
      tables: () => tables,
      sendGreResponse: (type, payload) => {
        sent.push({ type, payload })
        return Promise.resolve(true)
      },
    }),
  )
  dispatch.applyFamilyRequest({
    type: 36,
    msgId: 47,
    payCostsReq: {
      effectCostReq: {
        effectCostType: 1,
        costSelection: {
          ids: [101, 102],
          weights: [2, 1],
          minSel: 2,
          maxSel: 2_147_483_647,
          minWeight: -2_147_483_648,
          maxWeight: 2_147_483_647,
          listType: 0,
        },
      },
    },
  })

  expect(dispatch.prompt).toMatchObject({
    payingCost: true,
    canSubmit: false,
    selectNCandidates: [
      { instanceId: 101, weight: 2 },
      { instanceId: 102, weight: 1 },
    ],
  })
  bindingFor(dispatch, 'selectN').controls.toggle(
    viewFor(dispatch, 'selectN').selectNCandidates![0]!,
  )
  expect(dispatch.prompt).toMatchObject({ canSubmit: true })
  await bindingFor(dispatch, 'selectN').controls.submit()

  expect(sent).toEqual([
    {
      type: 'EffectCostResp_097b',
      payload: {
        gameStateId: 1,
        respId: 47,
        effectCostResp: { effectCostType: 1, costSelection: { ids: [101] } },
      },
    },
  ])
})

test('Collect evidence 6 reports the mana value of cards selected for exile', async () => {
  const sent: { type: string; payload: ClientToGREMessage }[] = []
  const tables: GreTables = {
    objects: new Map([
      [101, { instanceId: 101 }],
      [102, { instanceId: 102 }],
      [103, { instanceId: 103 }],
    ]),
    zones: new Map(),
    players: new Map(),
  }
  const dispatch = new GreDispatch(
    dispatchHost({
      tables: () => tables,
      sendGreResponse: (type, payload) => {
        sent.push({ type, payload })
        return Promise.resolve(true)
      },
    }),
  )
  dispatch.applyFamilyRequest({
    type: 36,
    msgId: 48,
    gameStateId: 58,
    prompt: { promptId: 12727 },
    payCostsReq: {
      effectCostReq: {
        effectCostType: 1,
        costSelection: {
          ids: [101, 102, 103],
          weights: [4, 2, 3],
          minSel: 0,
          maxSel: 3,
          minWeight: 6,
          maxWeight: 2_147_483_647,
          listType: 2,
        },
      },
    },
  })

  expect(dispatch.prompt).toMatchObject({
    canSubmit: false,
    message: 'Collect evidence 6',
    instruction: '0 of 6 mana value selected. Choose cards to exile from your graveyard.',
    submitLabel: 'Exile cards',
    weightUnit: 'mana value',
  })
  bindingFor(dispatch, 'selectN').controls.toggle(
    viewFor(dispatch, 'selectN').selectNCandidates![0]!,
  )
  expect(dispatch.prompt).toMatchObject({
    canSubmit: false,
    instruction: '4 of 6 mana value selected. Choose cards to exile from your graveyard.',
  })
  bindingFor(dispatch, 'selectN').controls.toggle(
    viewFor(dispatch, 'selectN').selectNCandidates![1]!,
  )
  expect(dispatch.prompt).toMatchObject({
    canSubmit: true,
    instruction: '6 mana value selected. Exile the selected cards.',
  })
  await bindingFor(dispatch, 'selectN').controls.submit()

  expect(sent).toEqual([
    {
      type: 'EffectCostResp_097b',
      payload: {
        gameStateId: 58,
        respId: 48,
        effectCostResp: { effectCostType: 1, costSelection: { ids: [101, 102] } },
      },
    },
  ])
})

test('abortable effect-cost selection cancels its action without accepting an empty payment', async () => {
  const sent: { type: string; payload: ClientToGREMessage }[] = []
  const dispatch = new GreDispatch(
    dispatchHost({
      sendGreResponse: (type, payload) => {
        sent.push({ type, payload })
        return Promise.resolve(true)
      },
    }),
  )
  dispatch.applyFamilyRequest({
    type: 36,
    msgId: 44,
    gameStateId: 79,
    allowCancel: 2,
    allowUndo: true,
    payCostsReq: {
      effectCostReq: {
        effectCostType: EffectCostType.Select,
        costSelection: { minSel: 1, maxSel: 1, ids: [101] },
      },
    },
  })

  expect(dispatch.prompt).toMatchObject({
    kind: 'selectN',
    canCancel: true,
    canSubmit: false,
    waiting: false,
  })
  await bindingFor(dispatch, 'selectN').controls.cancel()
  expect(sent).toEqual([{ type: 'CancelActionReq_097b', payload: { gameStateId: 79 } }])
  expect(dispatch.prompt).toMatchObject({
    kind: 'selectN',
    canCancel: true,
    canSubmit: false,
    waiting: true,
  })
  dispatch.retireCancelledAction()
  expect(dispatch.prompt).toBeNull()
})

test('non-abortable effect-cost selection has no cancel path', async () => {
  const sent: ClientToGREMessage[] = []
  const dispatch = new GreDispatch(
    dispatchHost({
      sendGreResponse: (_type, payload) => {
        sent.push(payload)
        return Promise.resolve(true)
      },
    }),
  )
  dispatch.applyFamilyRequest({
    type: 36,
    msgId: 45,
    gameStateId: 80,
    allowCancel: 3,
    payCostsReq: {
      effectCostReq: {
        effectCostType: EffectCostType.Select,
        costSelection: { minSel: 1, maxSel: 1, ids: [101] },
      },
    },
  })

  expect(dispatch.prompt).toMatchObject({ kind: 'selectN', canCancel: false, waiting: false })
  await bindingFor(dispatch, 'selectN').controls.cancel()
  expect(sent).toEqual([])
})

test('effect-cost selection cannot cancel while its response is in flight', async () => {
  const sent: string[] = []
  let finishResponse = () => {}
  const dispatch = new GreDispatch(
    dispatchHost({
      sendGreResponse: (type) => {
        sent.push(type)
        return new Promise<boolean>((resolve) => {
          finishResponse = () => resolve(true)
        })
      },
    }),
  )
  dispatch.applyFamilyRequest({
    type: 36,
    msgId: 46,
    gameStateId: 81,
    allowCancel: 2,
    payCostsReq: {
      effectCostReq: {
        effectCostType: EffectCostType.Select,
        costSelection: { minSel: 1, maxSel: 1, ids: [101] },
      },
    },
  })
  bindingFor(dispatch, 'selectN').controls.toggle(
    viewFor(dispatch, 'selectN').selectNCandidates![0],
  )

  const submitting = bindingFor(dispatch, 'selectN').controls.submit()
  expect(dispatch.prompt).toMatchObject({ kind: 'selectN', waiting: true })
  await bindingFor(dispatch, 'selectN').controls.cancel()
  expect(sent).toEqual(['EffectCostResp_097b'])

  finishResponse()
  await submitting
})

const selectionScenarios: {
  name: string
  type: GREMessageType
  req: GREToClientMessage
  picks: number[]
  field: string
}[] = [
  {
    name: 'plain dynamic IDs',
    type: 22,
    req: { selectNReq: { ids: [102, 101], minSel: 2, maxSel: 2 } },
    picks: [102, 101],
    field: 'selectNResp',
  },
  {
    name: 'static zero',
    type: 22,
    req: { selectNReq: { ids: [0, 4], listType: 3, staticList: 6, minSel: 1, maxSel: 1 } },
    picks: [0],
    field: 'selectNResp',
  },
  {
    name: 'weighted threshold cost',
    type: 36,
    req: {
      payCostsReq: {
        effectCostReq: {
          effectCostType: 1,
          costSelection: { ids: [101, 102], weights: [3, 2], minSel: 4, maxSel: 2147483647 },
        },
      },
    },
    picks: [102, 101],
    field: 'effectCostResp',
  },
  {
    name: 'exact-cardinality evidence',
    type: 36,
    req: {
      payCostsReq: {
        effectCostReq: {
          effectCostType: 1,
          costSelection: {
            ids: [101, 102],
            weights: [7, 2],
            minSel: 2,
            maxSel: 2,
            minWeight: 6,
            maxWeight: 2147483647,
          },
        },
      },
    },
    picks: [101, 102],
    field: 'effectCostResp',
  },
]
for (const scenario of selectionScenarios) {
  test(`${scenario.name} preserves exact encoded selection and correlation`, async () => {
    const host = encodedPromptHarness()
    host.owner.applyFamilyRequest({
      type: scenario.type,
      msgId: 77,
      gameStateId: 88,
      ...scenario.req,
    })
    for (const id of scenario.picks) {
      const bound = bindingFor(host.owner, 'selectN')
      expect(
        bound.controls.toggle(bound.view.selectNCandidates.find((c) => c.instanceId === id)!),
      ).toBe(true)
    }
    expect(await bindingFor(host.owner, 'selectN').controls.submit()).toBe(true)
    const response = await decodeGre(host.sent[0])
    expect(response).toMatchObject({
      gameStateId: 88,
      respId: 77,
      [scenario.field]:
        scenario.field === 'selectNResp'
          ? { ids: scenario.picks }
          : { effectCostType: 1, costSelection: { ids: scenario.picks } },
    })
  })
}

test('finite weight and cardinality bounds are both required and invalid edits never enter the draft', async () => {
  const host = promptHarness()
  host.owner.applyFamilyRequest({
    type: 36,
    msgId: 7,
    payCostsReq: {
      effectCostReq: {
        effectCostType: 1,
        costSelection: {
          ids: [101, 102, 103],
          weights: [7, 2, 4],
          minSel: 2,
          maxSel: 2,
          minWeight: 6,
          maxWeight: 9,
        },
      },
    },
  })
  expect(host.owner.prompt).toMatchObject({
    canSubmit: false,
    instruction: '0 selected, 0 total. Choose 2. Reach 6–9 total.',
  })
  const bound = bindingFor(host.owner, 'selectN')
  expect(bound.controls.toggle({ ...bound.view.selectNCandidates[0]!, instanceId: 999 })).toBe(
    false,
  )
  expect(bound.controls.toggle({ ...bound.view.selectNCandidates[0]!, interactionKey: 999 })).toBe(
    false,
  )
  expect(bound.controls.toggle(bound.view.selectNCandidates[0]!)).toBe(true)
  expect(await bound.controls.submit()).toBe(false)
  expect(host.owner.prompt).toMatchObject({
    canSubmit: false,
    instruction: '1 selected, 7 total. Choose 2.',
  })
  bound.controls.toggle(bound.view.selectNCandidates[2]!)
  expect(host.owner.prompt).toMatchObject({
    canSubmit: false,
    instruction: '2 selected, 11 total. Reach 6–9 total.',
  })
  bound.controls.toggle(bound.view.selectNCandidates[1]!)
  expect(host.owner.prompt).toMatchObject({
    canSubmit: false,
    instruction: '3 selected, 13 total. Choose 2. Reach 6–9 total.',
  })
  bound.controls.toggle(bound.view.selectNCandidates[1]!)
  expect(await bound.controls.submit()).toBe(false)
  bound.controls.toggle(bound.view.selectNCandidates[0]!)
  bound.controls.toggle(bound.view.selectNCandidates[1]!)
  expect(await bound.controls.submit()).toBe(true)
  expect(host.sent[0]?.payload).toMatchObject({
    effectCostResp: { costSelection: { ids: [103, 102] } },
  })
})

test('ordinary zero-selection response is accepted without allowing action cancellation', async () => {
  const host = encodedPromptHarness()
  host.owner.applyFamilyRequest({
    type: 22,
    msgId: 7,
    gameStateId: 88,
    allowCancel: 2,
    selectNReq: { ids: [101], minSel: 0, maxSel: 1 },
  })
  const bound = bindingFor(host.owner, 'selectN')
  expect(await bound.controls.cancel()).toBe(false)
  expect(await bound.controls.submit()).toBe(true)
  expect(await decodeGre(host.sent[0])).toMatchObject({
    respId: 7,
    gameStateId: 88,
    selectNResp: {},
  })
})

test('ordinary selection instructions use the family count bounds', () => {
  const h = promptHarness()
  h.owner.applyFamilyRequest({ type: 22, selectNReq: { ids: [101, 102], minSel: 1, maxSel: 2 } })
  bindingFor(h.owner, 'selectN').controls.toggle(viewFor(h.owner, 'selectN').selectNCandidates[0]!)
  expect(promptHeading(viewFor(h.owner, 'selectN'))).toBe('Choose options')
  expect(promptInstruction(viewFor(h.owner, 'selectN'))).toBe('1 selected. Choose 1–2.')
})

function libraryPick(
  promptId: number,
  selection: Partial<SelectNReq>,
  allowCancel: AllowCancel = AllowCancel.No,
): GREToClientMessage {
  return {
    type: GREMessageType.SelectNreq,
    gameStateId: 88,
    msgId: 77,
    allowCancel,
    prompt: { promptId },
    selectNReq: {
      context: SelectionContext.Resolution,
      optionContext: OptionContext.Resolution,
      listType: SelectionListType.Dynamic,
      idType: IdType.InstanceId,
      ids: [101, 102, 103, 104, 105],
      ...selection,
    },
  }
}

test('a fixed hand pick names its destination and submits the selected card IDs', async () => {
  for (const [promptId, count, heading, progress] of [
    [
      PROMPT_IDS.SELECT_N_PUT_ONE_IN_HAND,
      1,
      'Choose a card for your hand',
      '1 of 1 card selected.',
    ],
    [PROMPT_IDS.SELECT_N_STOCK_UP, 2, 'Choose 2 cards for your hand', '2 of 2 cards selected.'],
  ] as const) {
    const host = encodedPromptHarness()
    host.owner.applyFamilyRequest(
      libraryPick(promptId, { minSel: count, maxSel: count }),
      count === 2,
    )
    const binding = bindingFor(host.owner, 'selectN')
    expect(promptHeading(binding.view)).toBe(heading)
    expect(binding.view.submitLabel).toBe('Put in hand')
    expect(promptInstruction(binding.view)).toBe(progress.replace(/^\d+/, '0'))
    expect(await binding.controls.submit()).toBe(false)

    const picks = binding.view.selectNCandidates.slice(1, 1 + count)
    for (const candidate of picks) {
      expect(binding.controls.toggle(candidate)).toBe(true)
    }
    expect(promptInstruction(viewFor(host.owner, 'selectN'))).toBe(progress)
    expect(await binding.controls.submit()).toBe(true)
    expect(await decodeGre(host.sent[0])).toMatchObject({
      gameStateId: 88,
      respId: 77,
      selectNResp: { ids: picks.map(({ instanceId }) => instanceId) },
    })
  }
})

test('other library choices and ungrounded hand-pick requests keep neutral wording', () => {
  const one = PROMPT_IDS.SELECT_N_PUT_ONE_IN_HAND
  const two = PROMPT_IDS.SELECT_N_STOCK_UP
  const fixed = { minSel: 2, maxSel: 2 }
  for (const request of [
    libraryPick(PROMPT_IDS.CHOOSE_CARD, fixed),
    libraryPick(one, fixed),
    libraryPick(two, { minSel: 1, maxSel: 1 }),
    libraryPick(one, { minSel: 1 }),
    libraryPick(one, { minSel: 1, maxSel: 1 }, AllowCancel.Continue),
    libraryPick(two, { ...fixed, minSel: 0 }),
    libraryPick(two, { ...fixed, context: SelectionContext.None }),
    libraryPick(two, { ...fixed, optionContext: OptionContext.None }),
    libraryPick(two, { ...fixed, listType: SelectionListType.StaticSubset }),
    libraryPick(two, { ...fixed, idType: IdType.PromptParameterIndex }),
  ]) {
    const host = promptHarness()
    host.owner.applyFamilyRequest(request, true)
    const view = viewFor(host.owner, 'selectN')
    expect(promptHeading(view)).toBe('Choose options')
    expect(view.submitLabel).toBeUndefined()
  }
})

test('an older engine with an ambiguous fixed 2490 pick gets neutral wording', () => {
  const host = promptHarness()
  host.owner.applyFamilyRequest(libraryPick(PROMPT_IDS.SELECT_N_STOCK_UP, { minSel: 2, maxSel: 2 }))
  const view = viewFor(host.owner, 'selectN')
  expect(promptHeading(view)).toBe('Choose options')
  expect(view.submitLabel).toBeUndefined()
})

test('legacy weighted threshold instructions use total rather than cardinality', () => {
  const h = promptHarness()
  h.owner.applyFamilyRequest({
    type: 36,
    payCostsReq: {
      effectCostReq: {
        effectCostType: 1,
        costSelection: {
          ids: [101, 102],
          weights: [2, 2],
          minSel: 2,
          maxSel: 2147483647,
          minWeight: -2147483648,
          maxWeight: 2147483647,
        },
      },
    },
  })
  expect(h.owner.prompt).toMatchObject({
    canSubmit: false,
    instruction: '0 selected, 0 total. Reach at least 2 total.',
  })
  bindingFor(h.owner, 'selectN').controls.toggle(viewFor(h.owner, 'selectN').selectNCandidates[0]!)
  expect(h.owner.prompt).toMatchObject({
    canSubmit: true,
    instruction: '1 selected, 2 total. Ready to submit.',
  })
})

for (const selected of [1, 2]) {
  test(`named SelectN keeps exact prompt labels and encoded choice ${selected}`, async () => {
    const host = encodedPromptHarness()
    host.owner.applyFamilyRequest({
      type: 22,
      msgId: 77,
      gameStateId: 88,
      selectNReq: {
        minSel: 1,
        maxSel: 1,
        listType: 2,
        idType: 2,
        ids: [1, 2],
        prompt: {
          parameters: [
            { parameterName: 'Choice', type: 1, stringValue: 'red' },
            { parameterName: 'Choice', type: 1, stringValue: 'Artifact' },
          ],
        },
      },
    })
    const bound = bindingFor(host.owner, 'selectN')
    expect(
      bound.view.selectNCandidates.map((c) => ({
        id: c.instanceId,
        name: c.name,
        staticChoice: c.staticChoice,
      })),
    ).toEqual([
      { id: 1, name: 'red', staticChoice: true },
      { id: 2, name: 'Artifact', staticChoice: true },
    ])
    expect(
      bound.controls.toggle(bound.view.selectNCandidates.find((c) => c.instanceId === selected)!),
    ).toBe(true)
    expect(await bindingFor(host.owner, 'selectN').controls.submit()).toBe(true)
    expect(await decodeGre(host.sent[0])).toMatchObject({
      gameStateId: 88,
      respId: 77,
      selectNResp: { ids: [selected] },
    })
  })
}

test('a selection, search or grouping names the card that asks, not the ability being paid for on top of the stack', () => {
  const tables: GreTables = {
    objects: new Map([
      [50, { instanceId: 50, grpId: 500, type: GameObjectType.Card, zoneId: 28 }],
      [60, { instanceId: 60, grpId: 900, type: GameObjectType.Ability, zoneId: 27, parentId: 50 }],
      [70, { instanceId: 70, grpId: 700, type: GameObjectType.Card, zoneId: 28, parentId: 71 }],
      [71, { instanceId: 71, grpId: 701, type: GameObjectType.Card, zoneId: 28 }],
    ]),
    zones: new Map([
      [27, { zoneId: 27, type: ZoneType.Stack, ownerSeatId: 0, objectInstanceIds: [60] }],
    ]),
    players: new Map(),
  }
  const dispatch = new GreDispatch(
    dispatchHost({
      tables: () => tables,
      cardMeta: () =>
        new Map([
          [500, { grpId: 500, name: 'Mentor of the Meek' }],
          [700, { grpId: 700, name: 'Fertile Ground' }],
        ]),
    }),
  )
  const source = (sourceId?: number) => {
    dispatch.applyFamilyRequest({
      type: 22,
      msgId: 44,
      selectNReq: { minSel: 1, maxSel: 1, listType: 1, staticList: 6, ids: [], sourceId },
    })
    return viewFor(dispatch, 'selectN').source
  }

  expect(source(70)).toEqual({ instanceId: 70, name: 'Fertile Ground' })
  expect(source(60)).toEqual({ instanceId: 50, name: 'Mentor of the Meek' })
  dispatch.applyFamilyRequest({
    type: GREMessageType.SearchReq,
    msgId: 45,
    searchReq: { zonesToSearch: [], itemsToSearch: [], itemsSought: [], sourceId: 70 },
  })
  expect(viewFor(dispatch, 'search').source?.name).toBe('Fertile Ground')
  dispatch.applyFamilyRequest({
    type: GREMessageType.GroupReq,
    msgId: 46,
    groupReq: { instanceIds: [70], groupSpecs: [{ lowerBound: 0, upperBound: 1 }], sourceId: 70 },
  })
  expect(viewFor(dispatch, 'group').source?.name).toBe('Fertile Ground')
  // A card without a known name, a source that is no object (the legend rule's), and none at all.
  expect(source(71)).toBeUndefined()
  expect(source(15168)).toBeUndefined()
  expect(source()).toBeUndefined()
})
