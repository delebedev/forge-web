import { expect, test } from 'bun:test'
import { GreDispatch } from '@engine/runtime/gre-dispatch'
import {
  dispatchHost,
  encodedPromptHarness,
  bindingFor,
  decodeGre,
} from '@engine/testing/prompt-test-harness'
import { enumValue } from '@engine/wire/gre-proto'
import {
  CardMechanicType,
  GameObjectType,
  ParameterType,
  Visibility,
  ZoneType,
  type ClientToGREMessage,
  type GREToClientMessage,
} from '@engine/generated/gre'
import type { GreTables } from '@engine/state/gre-tables'

const request = (msgId = 7): GREToClientMessage => ({
  type: 45,
  msgId,
  gameStateId: 40,
  optionalActionMessage: { sourceId: 101 },
})

test('optional action presentation hydrates without changing response identity', async () => {
  let meta = new Map<
    number,
    { grpId: number; name?: string; abilities?: Record<number, { text: string }> }
  >()
  const sent: { type: string; payload: ClientToGREMessage }[] = []
  const tables: GreTables = {
    objects: new Map([
      [100, { instanceId: 100, type: 1, grpId: 42 }],
      [101, { instanceId: 101, type: 3, grpId: 700, parentId: 100 }],
    ]),
    zones: new Map(),
    players: new Map(),
  }
  const dispatch = new GreDispatch(
    dispatchHost({
      tables: () => tables,
      cardMeta: () => meta,
      sendGreResponse: (type, payload) => {
        sent.push({ type, payload })
        return Promise.resolve(true)
      },
    }),
  )

  dispatch.applyFamilyRequest({
    type: 45,
    msgId: 17,
    optionalActionMessage: { sourceId: 101, optionalActionTypes: [22] },
  })
  expect(dispatch.prompt).toMatchObject({
    kind: 'optionalAction',
    message: 'Optional action',
    result: 'Choose whether to move this card.',
  })

  meta = new Map([
    [
      42,
      {
        grpId: 42,
        name: 'Arabella',
        abilities: { 700: { text: 'Return Arabella to the command zone.' } },
      },
    ],
  ])
  dispatch.refreshPendingPrompts()
  expect(dispatch.prompt).toMatchObject({
    message: 'Optional action for Arabella',
    result: 'Return Arabella to the command zone.',
  })

  await bindingFor(dispatch, 'optionalAction').controls.respond(true)
  expect(sent).toEqual([
    {
      type: 'OptionalActionResp',
      payload: { gameStateId: 1, respId: 17, optionalResp: { response: 1 } },
    },
  ])
  expect(dispatch.prompt).toBeNull()
})

for (const accept of [true, false]) {
  test(`an untap decision names its own permanent and answers the offered request (${accept})`, async () => {
    const { owner, sent } = encodedPromptHarness({
      tables: () => ({
        objects: new Map([
          [101, { instanceId: 101, grpId: 42, zoneId: 28, visibility: Visibility.Public }],
        ]),
        players: new Map(),
        zones: new Map(),
      }),
      cardMeta: () => new Map([[42, { grpId: 42, name: 'The Blackstaff of Waterdeep' }]]),
    })
    owner.applyFamilyRequest({
      ...request(),
      optionalActionMessage: {
        sourceId: 101,
        recipientIds: [101],
        optionalActionTypes: [CardMechanicType.UntapPermanent],
      },
      prompt: {
        promptId: 137,
        parameters: [{ parameterName: 'CardId', type: ParameterType.Number, numberValue: 101 }],
      },
    })
    expect(owner.prompt).toMatchObject({
      message: 'Untap The Blackstaff of Waterdeep?',
      untapTargetId: 101,
      choiceLabels: { accept: 'Untap', decline: 'Leave tapped' },
    })
    expect(await bindingFor(owner, 'optionalAction').controls.respond(accept)).toBe(true)
    expect(await decodeGre(sent[0]!)).toMatchObject({
      gameStateId: 40,
      respId: 7,
      optionalResp: {
        response: await enumValue('OptionResponse', accept ? 'AllowYes' : 'CancelNo'),
      },
    })
  })

  test(`seat two answers a catalog question with its original request ID (${accept})`, async () => {
    const { owner, sent } = encodedPromptHarness({
      viewerSeatId: () => 2,
      tables: () => ({
        objects: new Map([
          [5, { instanceId: 5, grpId: 42, visibility: Visibility.Private, viewers: [2] }],
        ]),
        players: new Map(),
        zones: new Map(),
      }),
      cardMeta: () => new Map([[42, { grpId: 42, name: 'Dreamcatcher' }]]),
    })
    owner.applyFamilyRequest({
      ...request(),
      optionalActionMessage: { sourceId: 101, recipientIds: [5] },
      prompt: {
        promptId: 12211,
        parameters: [101, 5].map((numberValue) => ({
          parameterName: 'CardId',
          type: ParameterType.Number,
          numberValue,
        })),
      },
    })
    expect(owner.prompt).toMatchObject({
      message: 'Sacrifice Dreamcatcher?',
      choiceLabels: { accept: 'Sacrifice', decline: 'Don’t sacrifice' },
    })
    expect(await bindingFor(owner, 'optionalAction').controls.respond(accept)).toBe(true)
    expect(await decodeGre(sent[0]!)).toMatchObject({
      gameStateId: 40,
      respId: 7,
      optionalResp: {
        response: await enumValue('OptionResponse', accept ? 'AllowYes' : 'CancelNo'),
      },
    })
    expect(owner.prompt).toBeNull()
  })

  test(`optional shuffle ${accept} labels the branch and sends the matching outcome`, async () => {
    const { owner, sent } = encodedPromptHarness()
    owner.applyFamilyRequest({ ...request(), prompt: { promptId: 7221 } })
    expect(owner.prompt).toMatchObject({
      message: 'Shuffle the library?',
      result: 'Keep the chosen order if you skip the shuffle.',
      choiceLabels: { accept: 'Shuffle', decline: 'Keep order' },
    })
    expect(await bindingFor(owner, 'optionalAction').controls.respond(accept)).toBe(true)
    expect(await decodeGre(sent[0]!)).toMatchObject({
      gameStateId: 40,
      respId: 7,
      optionalResp: {
        response: await enumValue('OptionResponse', accept ? 'AllowYes' : 'CancelNo'),
      },
    })
    expect(owner.prompt).toBeNull()
  })

  test(`optional ${accept} encodes descriptor-owned outcome and retires`, async () => {
    const { owner, sent } = encodedPromptHarness()
    owner.applyFamilyRequest({
      ...request(),
      prompt: {
        promptId: 1159,
        parameters: [
          { parameterName: 'Cost', type: ParameterType.NonLocalizedString, stringValue: '{2}' },
        ],
      },
    })
    expect(owner.prompt).toMatchObject({ message: 'Pay {2}?', paymentCost: '{2}' })
    const bound = bindingFor(owner, 'optionalAction').controls
    expect(await bound.respond(accept)).toBe(true)
    expect(await decodeGre(sent[0]!)).toMatchObject({
      type: await enumValue('ClientMessageType', 'OptionalActionResp'),
      gameStateId: 40,
      respId: 7,
      systemSeatId: 1,
      optionalResp: {
        response: await enumValue('OptionResponse', accept ? 'AllowYes' : 'CancelNo'),
      },
    })
    expect(owner.prompt).toBeNull()
    owner.refreshPendingPrompts()
    expect(owner.prompt).toBeNull()
    expect(await bound.respond(!accept)).toBe(false)
  })
}

test(`optionalAction metadata refresh preserves controls and request identity`, async () => {
  const { owner, cardMeta, sent } = encodedPromptHarness()
  owner.applyFamilyRequest(request())
  const old = owner.prompt
  const bound = bindingFor(owner, 'optionalAction').controls
  cardMeta.set(201, { grpId: 201, name: 'Island' })
  owner.refreshPendingPrompts()
  expect(owner.prompt?.interactionKey).toBe(old?.interactionKey)
  expect(owner.bindPrompt(old)).toBeNull()

  expect(await bound.respond(false)).toBe(true)
  expect(await decodeGre(sent[0]!)).toMatchObject({ gameStateId: 40, respId: 7 })
})
test(`optionalAction stale input cannot send after asynchronous descriptor lookup and encoding`, async () => {
  const { owner, sent } = encodedPromptHarness()
  owner.applyFamilyRequest(request())
  const pending = bindingFor(owner, 'optionalAction').controls.respond(true)
  owner.applyFamilyRequest(request(8))
  const newer = owner.prompt
  expect(await pending).toBe(false)
  expect(sent).toEqual([])
  expect(owner.prompt).toBe(newer)
  expect(await bindingFor(owner, 'optionalAction').controls.respond(true)).toBe(true)
  expect(await decodeGre(sent[0]!)).toMatchObject({ respId: 8 })
})

function effectRequest(
  promptId: number,
  second?: number,
  recipientIds?: number[],
): GREToClientMessage {
  const cardId = (numberValue: number) => ({
    parameterName: 'CardId',
    type: ParameterType.Number,
    numberValue,
  })
  return {
    ...request(),
    optionalActionMessage: { sourceId: 103, recipientIds },
    prompt: {
      promptId,
      parameters: [cardId(101), ...(second === undefined ? [] : [cardId(second)])],
    },
  }
}

test('Grazilaxx asks about the blocked creature and each answer keeps its wire meaning', async () => {
  for (const accept of [true, false]) {
    const { owner, tables, cardMeta, sent } = encodedPromptHarness()
    tables.objects.set(103, {
      instanceId: 103,
      grpId: 2001,
      type: GameObjectType.Ability,
      parentId: 101,
    })
    cardMeta.set(201, {
      grpId: 201,
      name: 'Grazilaxx, Illithid Scholar',
      abilities: {
        2001: {
          text: 'Whenever a creature you control becomes blocked, you may return it to its owner’s hand.',
        },
      },
    })
    owner.applyFamilyRequest(effectRequest(7018, 102, [102]))
    expect(owner.prompt).toMatchObject({
      message: 'Return Savannah Lions to its owner’s hand?',
      result:
        'Whenever a creature you control becomes blocked, you may return it to its owner’s hand.',
      choiceLabels: { accept: 'Return to hand', decline: 'Don’t return' },
    })
    expect(await bindingFor(owner, 'optionalAction').controls.respond(accept)).toBe(true)
    expect(await decodeGre(sent[0]!)).toMatchObject({
      gameStateId: 40,
      respId: 7,
      optionalResp: {
        response: await enumValue('OptionResponse', accept ? 'AllowYes' : 'CancelNo'),
      },
    })
  }
})

test.each([
  [1159, 'Pay the mana cost?', 'Pay', 'Don’t pay'],
  [
    1355,
    'Return the targeted card from your graveyard to your hand?',
    'Return to hand',
    'Don’t return',
  ],
  [
    1860,
    'Return the targeted artifact card from your graveyard to your hand?',
    'Return to hand',
    'Don’t return',
  ],
  [1250, 'Search your library for a basic land card?', 'Search', 'Don’t search'],
  [1235, 'Search your library for basic land cards?', 'Search', 'Don’t search'],
  [2545, 'Search your library for a creature card?', 'Search', 'Don’t search'],
  [11038, 'Search your library for a card?', 'Search', 'Don’t search'],
  [1215, 'Copy that spell?', 'Copy spell', 'Don’t copy'],
  [15175, 'Copy that ability?', 'Copy ability', 'Don’t copy'],
  [9117, 'Copy it?', 'Copy', 'Don’t copy'],
  [13207, 'Exile the top card of your library?', 'Exile', 'Don’t exile'],
  [13399, 'Reveal cards from the top of your library?', 'Reveal', 'Don’t reveal'],
  [
    1063,
    'Return the targeted creature card from your graveyard to your hand?',
    'Return to hand',
    'Don’t return',
  ],
  [9773, 'Repeat this process?', 'Repeat', 'Stop'],
  [
    8328,
    'Return this card to the battlefield instead of learning?',
    'Return to battlefield',
    'Learn',
  ],
] as const)(
  'optional question %i describes its decision without metadata',
  (promptId, message, accept, decline) => {
    const { owner } = encodedPromptHarness()
    owner.applyFamilyRequest(effectRequest(promptId))
    expect(owner.prompt).toMatchObject({ message, choiceLabels: { accept, decline } })
  },
)

test.each([
  [1402, undefined, 'Put a +1/+1 counter on this card?', 'Put counters', 'Don’t put counters'],
  [6378, 3, 'Put 3 +1/+1 counters on this card?', 'Put counters', 'Don’t put counters'],
  [1056, undefined, 'Gain 1 life?', 'Gain 1 life', 'Don’t gain life'],
  [13172, 5, 'Gain 5 life?', 'Gain 5 life', 'Don’t gain life'],
  [8167, 5, 'Pay 5 life?', 'Pay 5 life', 'Don’t pay'],
  [6356, 5, 'Draw 5 cards?', 'Draw', 'Don’t draw'],
  [14697, 5, 'Mill 5 cards?', 'Mill', 'Don’t mill'],
] as const)(
  'optional counted question %i reads the specified amount and outcome',
  (promptId, amount, message, accept, decline) => {
    const { owner } = encodedPromptHarness()
    owner.applyFamilyRequest(effectRequest(promptId, amount))
    expect(owner.prompt).toMatchObject({ message, choiceLabels: { accept, decline } })
  },
)

test.each([
  [3893, 'Reveal Savannah Lions?', 'Reveal', 'Don’t reveal'],
  [2217, 'Exile Savannah Lions?', 'Exile', 'Don’t exile'],
  [1759, 'Put Savannah Lions into your graveyard?', 'Put in graveyard', 'Don’t move'],
  [12211, 'Sacrifice Savannah Lions?', 'Sacrifice', 'Don’t sacrifice'],
  [12344, 'Transform Savannah Lions?', 'Transform', 'Don’t transform'],
  [13947, 'Tap Savannah Lions?', 'Tap', 'Don’t tap'],
  [11874, 'Untap Savannah Lions?', 'Untap', 'Don’t untap'],
] as const)(
  'optional named question %i uses the matching recipient',
  (promptId, message, accept, decline) => {
    const { owner, tables } = encodedPromptHarness()
    tables.objects.set(102, { instanceId: 102, grpId: 202, visibility: Visibility.Public })
    owner.applyFamilyRequest(effectRequest(promptId, 102, [102]))
    expect(owner.prompt).toMatchObject({ message, choiceLabels: { accept, decline } })
  },
)

test('optional questions do not use hidden identities or guess a mismatched recipient', () => {
  const { owner, tables, setViewer } = encodedPromptHarness()
  const card = { instanceId: 102, grpId: 202, type: GameObjectType.Card }
  tables.objects.set(102, { ...card, visibility: Visibility.Private, viewers: [2] })
  owner.applyFamilyRequest(effectRequest(7018, 102, [102]))
  expect(owner.prompt?.message).toBe('Return this card to its owner’s hand?')

  setViewer(2)
  owner.refreshPendingPrompts()
  expect(owner.prompt?.message).toBe('Return Savannah Lions to its owner’s hand?')

  tables.objects.set(102, { ...card, visibility: Visibility.Public, isFacedown: true })
  owner.refreshPendingPrompts()
  expect(owner.prompt?.message).toBe('Return this card to its owner’s hand?')

  tables.objects.set(102, { ...card, visibility: Visibility.Public })
  owner.applyFamilyRequest(effectRequest(7018, 101, [102]))
  expect(owner.prompt?.message).toBe('Optional action')
  expect(owner.prompt).not.toHaveProperty('choiceLabels')

  tables.objects.set(102, { ...card, zoneId: 42 })
  tables.zones.set(42, {
    zoneId: 42,
    type: ZoneType.Library,
    ownerSeatId: 1,
    objectInstanceIds: [102],
  })
  owner.applyFamilyRequest(effectRequest(2217, 102, [102]))
  expect(JSON.stringify(owner.prompt)).not.toContain('Savannah Lions')
})

test.each([effectRequest(99999, 5), effectRequest(13172), effectRequest(13172, 5, [5])])(
  'unsupported or incomplete optional prompts keep neutral controls',
  (message) => {
    const { owner } = encodedPromptHarness()
    owner.applyFamilyRequest(message)
    expect(owner.prompt).toMatchObject({ message: 'Optional action', canSubmit: true })
    expect(owner.prompt).not.toHaveProperty('choiceLabels')
  },
)

test('a public ability cannot reveal the hidden parent through its rules text', () => {
  const { owner, tables, cardMeta, setViewer } = encodedPromptHarness()
  tables.objects.set(103, {
    instanceId: 103,
    grpId: 2001,
    type: GameObjectType.Ability,
    parentId: 101,
    visibility: Visibility.Public,
  })
  tables.objects.set(101, {
    instanceId: 101,
    grpId: 201,
    visibility: Visibility.Private,
    viewers: [2],
  })
  cardMeta.set(201, {
    grpId: 201,
    name: 'Mold Adder',
    abilities: { 2001: { text: 'You may put a +1/+1 counter on Mold Adder.' } },
  })
  owner.applyFamilyRequest(effectRequest(1402))
  expect(owner.prompt?.message).toBe('Put a +1/+1 counter on this card?')
  expect(JSON.stringify(owner.prompt)).not.toContain('Mold Adder')
  setViewer(2)
  owner.refreshPendingPrompts()
  expect(owner.prompt).toMatchObject({
    message: 'Put a +1/+1 counter on Mold Adder?',
    result: 'You may put a +1/+1 counter on Mold Adder.',
  })
})

test('a visible trigger still describes its effect after the parent token leaves', () => {
  const { owner, tables, cardMeta } = encodedPromptHarness()
  tables.objects.set(103, {
    instanceId: 103,
    grpId: 2001,
    type: GameObjectType.Ability,
    parentId: 101,
    visibility: Visibility.Public,
  })
  tables.objects.delete(101)
  const text = 'When this creature dies, you may have it deal 1 damage to any target.'
  cardMeta.set(201, { grpId: 201, name: 'Goblin Arsonist', abilities: { 2001: { text } } })
  owner.applyFamilyRequest({ ...request(), optionalActionMessage: { sourceId: 103 } })
  expect(owner.prompt).toMatchObject({ message: 'Optional action', result: text })
})

test('a reveal names the preview only for the player who can see it', () => {
  const { owner, tables, setViewer } = encodedPromptHarness()
  tables.objects.set(102, {
    instanceId: 102,
    grpId: 202,
    visibility: Visibility.Private,
    viewers: [2],
  })
  owner.applyFamilyRequest(effectRequest(3893, 102, [102]))
  expect(owner.prompt?.message).toBe('Reveal that card?')
  setViewer(2)
  owner.refreshPendingPrompts()
  expect(owner.prompt?.message).toBe('Reveal Savannah Lions?')
  owner.applyFamilyRequest(effectRequest(3893))
  expect(owner.prompt).not.toHaveProperty('choiceLabels')
})
