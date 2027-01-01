import { expect, test } from 'bun:test'
import {
  castingOptionCandidateView,
  modeSelectionAllowed,
  optionalActionPresentation,
  targetCandidateView,
} from './gre-view'
import type { GreTables } from './gre-tables'
import {
  CastingTimeOptionType,
  type CastingTimeOptionReq,
  ZoneType,
  type GREToClientMessage,
  type ParameterType,
  type Prompt,
} from '../generated/gre'
import type { CardMeta } from './gre-view-types'

const tables: GreTables = {
  objects: new Map([[100, { instanceId: 100, grpId: 42 }]]),
  zones: new Map(),
  players: new Map(),
}
const cardMeta = new Map<number, CardMeta>([
  [
    42,
    {
      grpId: 42,
      abilities: {
        700: { text: 'Gift a tapped Fish token — {1}', manaCost: '{1}' },
        801: { text: 'Return target creature to its owner’s hand — {2}{U}', manaCost: '{2}{U}' },
        802: { text: 'Draw two cards', manaCost: null },
      },
    },
  ],
])

test('casting options join flat and modal ability presentation to the affected card', () => {
  expect(
    castingOptionCandidateView(
      {
        ctoId: 3,
        castingTimeOptionType: 5,
        affectedId: 100,
        grpId: 700,
      },
      tables,
      cardMeta,
    ),
  ).toMatchObject({
    ctoId: 3,
    grpId: 700,
    label: 'Gift a tapped Fish token — {1}',
  })

  expect(
    castingOptionCandidateView(
      {
        ctoId: 9,
        castingTimeOptionType: 10,
        affectedId: 100,
        modalReq: {
          abilityGrpId: 800,
          minSel: 1,
          maxSel: 2,
          modalOptions: [{ grpId: 801 }, { grpId: 802 }],
        },
      },
      tables,
      cardMeta,
      [802],
    ),
  ).toMatchObject({
    ctoId: 9,
    abilityGrpId: 800,
    minSelect: 1,
    maxSelect: 2,
    modalOptions: [
      { grpId: 801, label: 'Return target creature to its owner’s hand — {2}{U}', selected: false },
      { grpId: 802, label: 'Draw two cards', selected: true },
    ],
  })
})

test('casting options use human fallbacks when ability metadata is absent', () => {
  expect(
    castingOptionCandidateView(
      {
        ctoId: 4,
        castingTimeOptionType: 5,
        affectedId: 100,
        grpId: 999,
      },
      tables,
      new Map(),
    )?.label,
  ).toBe('Pay the additional cost')

  expect(
    castingOptionCandidateView(
      {
        ctoId: 5,
        castingTimeOptionType: 10,
        affectedId: 100,
        modalReq: { modalOptions: [{ grpId: 901 }, { grpId: 902 }] },
      },
      tables,
      new Map(),
    )?.modalOptions.map((option) => option.label),
  ).toEqual(['First choice', 'Second choice'])

  expect(
    castingOptionCandidateView(
      {
        ctoId: 6,
        castingTimeOptionType: 11,
        selectNReq: {
          ids: [1, 2],
          prompt: {
            parameters: [
              { type: 5, promptId: 15008 },
              { type: 5, promptId: 4160 },
            ],
          },
        },
      },
      tables,
      new Map(),
    )?.selectNOptions,
  ).toEqual([
    { id: 1, label: 'Blight cost' },
    { id: 2, label: 'Mana cost' },
  ])
})

test('mana type options preserve request colors and staged choice', () => {
  expect(
    castingOptionCandidateView(
      {
        ctoId: 2,
        castingTimeOptionType: 9,
        selectManaTypeReq: { manaColors: [10, 5] },
      },
      tables,
      new Map(),
      [],
      new Map([[2, 10]]),
    ),
  ).toMatchObject({
    ctoId: 2,
    manaColors: [10, 5],
    selectedManaColor: 10,
  })
})
test('target options use relative players and neutral card fallbacks', () => {
  const targetTables: GreTables = {
    objects: new Map([[100, { instanceId: 100, grpId: 42 }]]),
    zones: new Map(),
    players: new Map([[2, { systemSeatNumber: 2 }]]),
  }

  expect(targetCandidateView({ targetInstanceId: 2 }, 0, targetTables, new Map(), 1)?.name).toBe(
    'Opponent',
  )
  expect(targetCandidateView({ targetInstanceId: 100 }, 0, targetTables, new Map(), 1)?.name).toBe(
    'Card',
  )
})

test('optional actions prefer localized ability text and retain source context', () => {
  const optionalTables: GreTables = {
    objects: new Map([
      [100, { instanceId: 100, type: 1, grpId: 42 }],
      [101, { instanceId: 101, type: 3, grpId: 700, parentId: 100 }],
      [102, { instanceId: 102, type: 1, grpId: 43 }],
    ]),
    zones: new Map(),
    players: new Map(),
  }
  const meta = new Map<number, CardMeta>([
    [
      42,
      {
        grpId: 42,
        name: 'Arabella',
        abilities: { 700: { text: 'Return Arabella to the command zone.' } },
      },
    ],
    [43, { grpId: 43, name: 'Target card' }],
  ])

  expect(
    optionalActionPresentation(
      { optionalActionMessage: { sourceId: 101, recipientIds: [102], optionalActionTypes: [22] } },
      optionalTables,
      meta,
    ),
  ).toEqual({
    title: 'Optional action for Arabella',
    detail: 'Return Arabella to the command zone.',
  })
  expect(
    optionalActionPresentation(
      { optionalActionMessage: { sourceId: 100, recipientIds: [102], optionalActionTypes: [22] } },
      optionalTables,
      meta,
    ),
  ).toEqual({
    title: 'Optional action for Arabella',
    detail: 'Choose whether to move Target card.',
  })
  expect(
    optionalActionPresentation(
      { optionalActionMessage: { sourceId: 100, recipientIds: [102], optionalActionTypes: [22] } },
      optionalTables,
      new Map(),
    ).detail,
  ).toBe('Choose whether to move this card.')
})

test('the command-zone choice names the commander, the command zone and where it stays', () => {
  const commanderTables = (zoneType: ZoneType): GreTables => ({
    objects: new Map([[205, { instanceId: 205, type: 1, grpId: 42 }]]),
    zones: new Map([
      [33, { zoneId: 33, type: zoneType, ownerSeatId: 1, objectInstanceIds: [205] }],
    ]),
    players: new Map(),
  })
  const meta = new Map<number, CardMeta>([[42, { grpId: 42, name: 'Arabella, Abandoned Doll' }]])
  const request: GREToClientMessage = {
    prompt: { promptId: 144 },
    optionalActionMessage: { sourceId: 900, recipientIds: [205], optionalActionTypes: [22] },
  }

  expect(optionalActionPresentation(request, commanderTables(ZoneType.Graveyard), meta)).toEqual({
    title: 'Return Arabella, Abandoned Doll to the command zone?',
    detail: '',
    choiceLabels: { accept: 'Command zone', decline: 'Leave in graveyard' },
  })
  expect(
    optionalActionPresentation(request, commanderTables(ZoneType.Exile), meta).choiceLabels,
  ).toEqual({ accept: 'Command zone', decline: 'Leave in exile' })
  expect(
    optionalActionPresentation(request, commanderTables(ZoneType.Hand), new Map()),
  ).toMatchObject({
    title: 'Return your commander to the command zone?',
    choiceLabels: { decline: 'Leave in hand' },
  })
})

const fabricateTables: GreTables = {
  objects: new Map([
    [100, { instanceId: 100, type: 1, grpId: 42 }],
    [101, { instanceId: 101, type: 3, grpId: 900, parentId: 100 }],
  ]),
  zones: new Map(),
  players: new Map(),
}

function fabricatePrompt(
  ability: { keyword: string; text: string; fabricateAmount?: number },
  { grant = false, sourceId = 101 } = {},
) {
  const abilities = { 900: ability }
  const meta = new Map<number, CardMeta>([
    [42, { grpId: 42, name: 'Bear', abilities: grant ? {} : abilities }],
    [43, { grpId: 43, name: 'Granting card', abilities: grant ? abilities : {} }],
  ])
  return optionalActionPresentation({ optionalActionMessage: { sourceId } }, fabricateTables, meta)
}

test('a printed Fabricate trigger names the counter and Servo outcomes', () => {
  expect(
    fabricatePrompt({ keyword: 'Fabricate', text: 'Fabricate 1', fabricateAmount: 1 }),
  ).toEqual({
    title: 'Fabricate 1 for Bear',
    detail: 'Put a +1/+1 counter on Bear, or create a 1/1 Servo.',
    choiceLabels: { accept: '+1/+1 counter', decline: 'Servo' },
  })
})

test('a printed Fabricate trigger pluralizes both outcomes', () => {
  expect(
    fabricatePrompt({ keyword: 'Fabricate', text: 'Fabricate 2', fabricateAmount: 2 }).choiceLabels,
  ).toEqual({ accept: '2 +1/+1 counters', decline: '2 Servos' })
})

test('a granted Fabricate trigger names both outcomes even when reworded', () => {
  expect(
    fabricatePrompt(
      { keyword: 'Manufacture', text: 'Changed reminder text.', fabricateAmount: 1 },
      { grant: true },
    ),
  ).toEqual({
    title: 'Fabricate 1 for Bear',
    detail: 'Put a +1/+1 counter on Bear, or create a 1/1 Servo.',
    choiceLabels: { accept: '+1/+1 counter', decline: 'Servo' },
  })
})

test('old keyword wording alone does not label the outcomes', () => {
  expect(fabricatePrompt({ keyword: 'Fabricate 2', text: 'Counter or Servo reminder.' })).toEqual({
    title: 'Optional action for Bear',
    detail: 'Counter or Servo reminder.',
  })
})

test('an optional action sourced from the card does not name Fabricate outcomes', () => {
  expect(
    fabricatePrompt(
      { keyword: 'Fabricate', text: 'Fabricate 1', fabricateAmount: 1 },
      { sourceId: 100 },
    ),
  ).toEqual({
    title: 'Optional action for Bear',
    detail: "Choose whether to use Bear's optional effect.",
  })
})

test('modal projection exposes additional costs, exclusions, and payable subsets', () => {
  const request: CastingTimeOptionReq = {
    ctoId: 9,
    castingTimeOptionType: 10,
    affectedId: 100,
    modalReq: {
      minSel: 1,
      maxSel: 2,
      modalOptions: [
        {
          grpId: 801,
          modeCost: [
            { manaCost: { color: [7], count: 2 } },
            { manaCost: { color: [2], count: 1 } },
          ],
        },
        { grpId: 804, modeCost: [{ manaCost: { color: [7], count: 3 } }] },
      ],
      excludedOptions: [{ grpId: 803, modeCost: [{ manaCost: { color: [7], count: 1 } }] }],
      modeCostSolutions: [{ modeGrpIds: [801] }, { modeGrpIds: [804] }],
    },
  }

  const view = castingOptionCandidateView(request, tables, cardMeta, [801, 804])!
  expect(view.selectionPayable).toBe(false)
  expect(view.modalOptions).toEqual([
    {
      index: 0,
      grpId: 801,
      label: 'Return target creature to its owner’s hand — {2}{U}',
      rulesText: 'Return target creature to its owner’s hand — {2}{U}',
      additionalCost: '{2}{U}',
      available: true,
      selectable: true,
      selected: true,
      selectedCount: 1,
    },
    {
      index: 1,
      grpId: 804,
      label: 'Second choice',
      additionalCost: '{3}',
      available: true,
      selectable: true,
      selected: true,
      selectedCount: 1,
    },
    {
      index: 0,
      grpId: 803,
      label: 'Unavailable choice',
      additionalCost: '{1}',
      available: false,
      selectable: false,
      selected: false,
      selectedCount: 0,
    },
  ])
  const partial = castingOptionCandidateView(request, tables, cardMeta, [801])!
  expect(partial.selectionPayable).toBe(true)
  expect(partial.modalOptions[0]!.selectable).toBe(true)
  expect(partial.modalOptions[1]!.selectable).toBe(false)
})

test('missing and empty mode cost solutions leave modal selection unconstrained', () => {
  expect(modeSelectionAllowed({}, [801])).toBe(true)
  expect(modeSelectionAllowed({ modeCostSolutions: [] }, [801])).toBe(true)
})

test('mode cost solutions preserve repeated-mode cardinality', () => {
  const request = { modeCostSolutions: [{ modeGrpIds: [801, 801, 802] }] }
  expect(modeSelectionAllowed(request, [801, 801], true)).toBe(true)
  expect(modeSelectionAllowed(request, [801, 801, 802])).toBe(true)
  expect(modeSelectionAllowed(request, [801, 802, 802])).toBe(false)
})

test('cost choices project aligned Forge text and typed native fallbacks without changing ids', () => {
  const view = castingOptionCandidateView(
    {
      ctoId: 41,
      castingTimeOptionType: 11,
      selectNReq: {
        ids: [9, 0, 17, 22, 30, 31, 32, 33],
        prompt: {
          parameters: [
            { type: 1, stringValue: '  Sacrifice an artifact  ' },
            { type: 1, stringValue: 'Invalid slot' },
            { type: 1, stringValue: 'Discard a card' },
            { type: 5, promptId: 1523 },
            { type: 5, promptId: 1024 },
            { type: 1, stringValue: ' ', promptId: 1523 },
            { type: 2, stringValue: 'Wrong type', promptId: 1024 },
            { type: 5, promptId: 4275 },
          ],
        },
      },
    },
    tables,
    cardMeta,
  )!
  expect(view.ctoId).toBe(41)
  expect(view.selectNOptions).toEqual([
    { id: 9, label: 'Sacrifice an artifact' },
    { id: 17, label: 'Discard a card' },
    { id: 22, label: 'Sacrifice an artifact' },
    { id: 30, label: 'Discard a card' },
    { id: 31, label: 'Choose this cost option' },
    { id: 32, label: 'Choose this cost option' },
    { id: 33, label: 'Pay 3 life' },
  ])
})

test('optional costs prefer typed Forge text while retaining catalog and type fallbacks', () => {
  const option: CastingTimeOptionReq = {
    ctoId: 1,
    castingTimeOptionType: CastingTimeOptionType.Kicker,
    affectedId: 100,
    grpId: 700,
  }
  const prompt = (type: ParameterType, text: string, name = 'Cost'): Prompt => ({
    parameters: [{ parameterName: name, type, stringValue: text }],
  })
  expect(
    castingOptionCandidateView(
      { ...option, prompt: prompt(1, ' Kicker - {4} ') },
      tables,
      cardMeta,
    ),
  ).toMatchObject({ ctoId: 1, grpId: 700, label: 'Kicker - {4}' })
  for (const invalid of [
    prompt(5, 'Wrong type'),
    prompt(1, ' '),
    prompt(1, 'Other text', 'Source'),
  ]) {
    expect(
      castingOptionCandidateView({ ...option, prompt: invalid }, tables, cardMeta)?.label,
    ).toBe('Gift a tapped Fish token — {1}')
    expect(
      castingOptionCandidateView({ ...option, prompt: invalid }, tables, new Map())?.label,
    ).toBe('Pay kicker')
  }
  expect(
    castingOptionCandidateView(
      { ...option, castingTimeOptionType: 1, prompt: prompt(1, 'Kicker') },
      tables,
      new Map(),
    )?.label,
  ).toBe('Cast without an additional cost')
})

test('typed payment cost replaces optional-effect wording without inferring intent from source text', () => {
  const payment = (type: ParameterType, stringValue: string) =>
    optionalActionPresentation(
      {
        optionalActionMessage: { sourceId: 100 },
        prompt: { parameters: [{ parameterName: 'Cost', type, stringValue }] },
      },
      tables,
      cardMeta,
    )
  expect(payment(1, '{2}')).toMatchObject({ title: 'Pay {2}?', paymentCost: '{2}' })
  expect(payment(1, '{X}')).toMatchObject({ title: 'Pay {X}?', paymentCost: '{X}' })
  expect(payment(2, '{2}').title).toBe('Optional action')
  expect(payment(1, '').title).toBe('Optional action')
})

// Chameleon (grpId 50) entered as a copy of Jin Sakai (grpId 60) under its own name; the
// trigger it carries is Jin Sakai's, so only Jin Sakai's card describes its ability and modes.
const copyTables: GreTables = {
  objects: new Map([
    [119, { instanceId: 119, grpId: 900, parentId: 113 }],
    [113, { instanceId: 113, grpId: 50 }],
  ]),
  zones: new Map(),
  players: new Map(),
}
const chameleon: CardMeta = {
  grpId: 50,
  name: 'Chameleon, Master of Disguise',
  abilities: { 500: { text: 'You may have Chameleon enter as a copy', manaCost: null } },
}
const jinSakai: CardMeta = {
  grpId: 60,
  name: 'Jin Sakai, Ghost of Tsushima',
  abilities: {
    900: {
      text: 'Whenever a creature you control attacks alone, Jin Sakai, Ghost of Tsushima has you choose one —',
      manaCost: null,
    },
    901: { text: 'Standoff — It gains double strike until end of turn.', manaCost: null },
    902: {
      text: "Ghost — Jin Sakai, Ghost of Tsushima can't be blocked this turn.",
      manaCost: null,
    },
  },
}
const copiedTrigger: CastingTimeOptionReq = {
  ctoId: 2,
  castingTimeOptionType: 10,
  affectedId: 119,
  grpId: 900,
  modalReq: {
    abilityGrpId: 900,
    minSel: 1,
    maxSel: 1,
    modalOptions: [{ grpId: 901 }, { grpId: 902 }],
  },
}
const modeLabels = (meta: Map<number, CardMeta>) =>
  castingOptionCandidateView(copiedTrigger, copyTables, meta)!.modalOptions.map(
    (option) => option.label,
  )

test("a renamed copy's modal trigger shows the modes of the card it copies, under the copy's name", () => {
  expect(
    modeLabels(
      new Map([
        [50, chameleon],
        [60, jinSakai],
      ]),
    ),
  ).toEqual([
    'Standoff — It gains double strike until end of turn.',
    "Ghost — Chameleon, Master of Disguise can't be blocked this turn.",
  ])
  expect(
    castingOptionCandidateView(
      copiedTrigger,
      copyTables,
      new Map([
        [50, chameleon],
        [60, jinSakai],
      ]),
    )!.label,
  ).toBe(
    'Whenever a creature you control attacks alone, Chameleon, Master of Disguise has you choose one —',
  )
})

test("a modal option keeps its own card's text over another card that prints the same ids", () => {
  const own: CardMeta = {
    ...chameleon,
    abilities: { 901: { text: 'Own first mode', manaCost: null } },
  }
  expect(
    modeLabels(
      new Map([
        [60, jinSakai],
        [50, own],
      ]),
    ),
  ).toEqual(['Own first mode', "Ghost — Chameleon, Master of Disguise can't be blocked this turn."])
})

test('a modal option no card describes keeps the generic label', () => {
  expect(modeLabels(new Map([[50, chameleon]]))).toEqual(['First choice', 'Second choice'])
})

test("a modal spell's option label never borrows the text of an ability that shares its card grpId", () => {
  // A spell's option carries its card grpId (77); Jin Sakai happens to print an ability with key 77.
  const spellTables: GreTables = {
    objects: new Map([[300, { instanceId: 300, grpId: 77 }]]),
    zones: new Map(),
    players: new Map(),
  }
  const command: CardMeta = {
    grpId: 77,
    name: 'Some Command',
    abilities: { 771: { text: 'Draw a card.', manaCost: null } },
  }
  const unrelated: CardMeta = {
    ...jinSakai,
    abilities: { 77: { text: 'Unrelated ability', manaCost: null } },
  }
  const view = castingOptionCandidateView(
    {
      ctoId: 3,
      castingTimeOptionType: 10,
      affectedId: 300,
      grpId: 77,
      modalReq: { abilityGrpId: 770, minSel: 1, maxSel: 1, modalOptions: [{ grpId: 771 }] },
    },
    spellTables,
    new Map([
      [60, unrelated],
      [77, command],
    ]),
  )!
  expect(view.label).toBe('Choose a mode')
  expect(view.modalOptions.map((option) => option.label)).toEqual(['Draw a card.'])
})

test('an optional action that costs something is titled with that cost', () => {
  const gixTables: GreTables = {
    objects: new Map([
      [300, { instanceId: 300, type: 1, grpId: 77 }],
      [301, { instanceId: 301, type: 3, grpId: 7701, parentId: 300 }],
    ]),
    zones: new Map(),
    players: new Map(),
  }
  const gix = new Map<number, CardMeta>([
    [
      77,
      {
        grpId: 77,
        name: 'Gix, Yawgmoth Praetor',
        abilities: {
          7701: { text: 'Its controller may pay 1 life. If they do, they draw a card.' },
        },
      },
    ],
  ])
  const ask = (promptId: number, second?: number) =>
    optionalActionPresentation(
      {
        prompt: {
          promptId,
          parameters: [
            { parameterName: 'CardId', type: 2 as ParameterType, numberValue: 300 },
            ...(second == null
              ? []
              : [{ parameterName: 'CardId', type: 2 as ParameterType, numberValue: second }]),
          ],
        },
        optionalActionMessage: { sourceId: 301 },
      },
      gixTables,
      gix,
    )

  expect(ask(3003)).toEqual({
    title: 'Pay 1 life?',
    detail: 'Its controller may pay 1 life. If they do, they draw a card.',
    choiceLabels: { accept: 'Pay 1 life', decline: 'Don’t pay' },
  })
  expect(ask(2233).title).toBe('Pay 2 life?')
  expect(ask(2248).title).toBe('Pay 3 life?')
  expect(ask(8167, 5).title).toBe('Pay 5 life?')
  expect(ask(1151).title).toBe('Pay 1 energy?')
  expect(ask(1150).choiceLabels).toEqual({ accept: 'Pay 2 energy', decline: 'Don’t pay' })
  expect(ask(1001).title).toBe('Draw a card?')
  expect(ask(6356, 3).title).toBe('Draw 3 cards?')
  expect(ask(6030).title).toBe('Mill 2 cards?')
  expect(ask(14697, 6).title).toBe('Mill 6 cards?')
  expect(ask(8606).title).toBe('Discard your hand?')
  expect(ask(12211, 300).title).toBe('Sacrifice Gix, Yawgmoth Praetor?')
  // A count prompt without its count falls back to the generic question.
  expect(ask(8167).title).toBe('Optional action for Gix, Yawgmoth Praetor')
})
