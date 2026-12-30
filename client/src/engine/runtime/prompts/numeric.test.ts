import { expect, test } from 'bun:test'
import { GreDispatch } from '@engine/runtime/gre-dispatch'
import {
  dispatchHost,
  promptHarness,
  encodedPromptHarness,
  bindingFor,
  decodeGre,
} from '../../testing/prompt-test-harness'
import {
  ClientMessageType,
  NumericInputType,
  ParameterType,
  type GREToClientMessage,
} from '@engine/generated/gre'
import { type ClientToGREMessage } from '@engine/generated/gre'
import type { GreTables } from '@engine/state/gre-tables'
const numeric = (msgId = 1): GREToClientMessage => ({
  type: 43,
  msgId,
  gameStateId: 10,
  numericInputReq: {
    numericInputType: 1,
    minValue: 0,
    maxValue: 4,
    stepSize: 1,
    disallowedValues: [1, 3],
  },
})

test('numeric edits use current draft, skip forbidden values, and publish only committed changes', async () => {
  const { owner, observed, sent } = promptHarness()
  owner.applyFamilyRequest(numeric())
  const binding = bindingFor(owner, 'numericInput')
  expect(binding.view.decrementEnabled).toBe(false)
  expect(binding.controls.adjust(-1)).toBe(false)
  expect(observed).toEqual([])
  expect(binding.controls.adjust(1)).toBe(true)
  expect(binding.controls.adjust(1)).toBe(true)
  expect(owner.prompt).toMatchObject({ numericValue: 4, incrementEnabled: false })
  owner.refreshPendingPrompts()
  expect(owner.prompt).toMatchObject({ numericValue: 4 })
  await binding.controls.submit()
  expect(sent[0]?.payload).toEqual({
    respId: 1,
    gameStateId: 10,
    numericInputResp: { numericInputValue: 4 },
  })
  expect(
    observed.map(
      (view) =>
        view && {
          value: view.kind === 'numericInput' ? view.numericValue : null,
          waiting: !!view.waiting,
        },
    ),
  ).toEqual([
    { value: 2, waiting: false },
    { value: 4, waiting: false },
    { value: 4, waiting: true },
    null,
  ])
})

test('numeric input stages a bounded X choice and preserves response identity', async () => {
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
      cardMeta: () => new Map([[42, { grpId: 42, name: 'Wildborn Preserver' }]]),
      sendGreResponse: (type, payload) => {
        sent.push({ type, payload })
        return Promise.resolve(true)
      },
    }),
  )

  dispatch.applyFamilyRequest({
    type: 43,
    msgId: 17,
    gameStateId: 23,
    numericInputReq: { minValue: 0, maxValue: 3, stepSize: 1, sourceId: 101, numericInputType: 1 },
  })
  expect(dispatch.prompt).toMatchObject({
    kind: 'numericInput',
    message: 'Choose X for Wildborn Preserver',
    numericValue: 0,
    numericMin: 0,
    numericMax: 3,
  })

  bindingFor(dispatch, 'numericInput').controls.adjust(1)
  bindingFor(dispatch, 'numericInput').controls.adjust(1)
  await bindingFor(dispatch, 'numericInput').controls.submit()

  expect(sent).toEqual([
    {
      type: 'NumericInputResp_097b',
      payload: { gameStateId: 23, respId: 17, numericInputResp: { numericInputValue: 2 } },
    },
  ])
  expect(dispatch.prompt).toBeNull()
})

test('numeric input encodes the nested protocol default body for X equals zero', async () => {
  const { owner, sent } = encodedPromptHarness()
  owner.applyFamilyRequest({
    type: 43,
    msgId: 9,
    gameStateId: 11,
    numericInputReq: { minValue: 0, maxValue: 2, stepSize: 1, numericInputType: 1 },
  })
  const bound = bindingFor(owner, 'numericInput')
  expect(bound.view.numericValue).toBe(0)
  expect(bound.controls.adjust(-1)).toBe(false)
  expect(await bound.controls.submit()).toBe(true)
  expect(sent).toHaveLength(1)
  expect(await decodeGre(sent[0])).toEqual({
    type: ClientMessageType.NumericInputResp,
    systemSeatId: 1,
    gameStateId: 11,
    respId: 9,
    numericInputResp: {},
  })
  expect(owner.prompt).toBeNull()
})

test('an X cost reduction appears in the existing instruction line', () => {
  const { owner } = promptHarness()
  owner.applyFamilyRequest({
    ...numeric(),
    numericInputReq: { numericInputType: NumericInputType.ChooseX, maxValue: 6, stepSize: 1 },
    prompt: {
      promptId: 51,
      parameters: [
        {
          parameterName: 'instruction',
          type: ParameterType.NonLocalizedString,
          stringValue: 'Cost reduction covers 3 generic mana of the X cost.',
        },
      ],
    },
  })
  expect(bindingFor(owner, 'numericInput').view).toMatchObject({
    message: 'Choose X',
    instruction:
      'Choose X from 0 to 6. Cost reduction covers 3 generic mana of the X cost. Use minus and plus to change the amount.',
  })
})

test('an effect amount shows the engine instruction and submits the chosen amount', async () => {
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
    type: 43,
    msgId: 21,
    gameStateId: 30,
    numericInputReq: { minValue: 1, maxValue: 2147483647, stepSize: 1, numericInputType: 2 },
    prompt: {
      promptId: 51,
      parameters: [
        { parameterName: 'CardId', type: 2, numberValue: 0 },
        {
          parameterName: 'instruction',
          type: 1,
          stringValue: 'Life bid: raise the high bid of 2 life by',
        },
      ],
    },
  })
  expect(dispatch.prompt).toMatchObject({
    kind: 'numericInput',
    message: 'Life bid: raise the high bid of 2 life by',
    instruction: 'Choose an amount from 1 or more. Use minus and plus to change the amount.',
    numericAmount: true,
    numericValue: 1,
    numericMin: 1,
    numericMax: 2147483647,
  })

  bindingFor(dispatch, 'numericInput').controls.adjust(1)
  await bindingFor(dispatch, 'numericInput').controls.submit()

  expect(sent).toEqual([
    {
      type: 'NumericInputResp_097b',
      payload: { gameStateId: 30, respId: 21, numericInputResp: { numericInputValue: 2 } },
    },
  ])
})

test('an effect amount without an instruction is labelled as an amount, not an X', () => {
  const dispatch = new GreDispatch(dispatchHost({}))
  dispatch.applyFamilyRequest({
    type: 43,
    msgId: 22,
    gameStateId: 31,
    numericInputReq: { minValue: 0, maxValue: 5, stepSize: 1, numericInputType: 2 },
  })
  expect(dispatch.prompt).toMatchObject({ kind: 'numericInput', message: 'Choose an amount' })
})

test('other numeric requests remain unsupported instead of being mislabeled', () => {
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
    type: 43,
    msgId: 10,
    gameStateId: 12,
    numericInputReq: { minValue: 0, maxValue: 6, stepSize: 1, numericInputType: 4 },
  })
  expect(dispatch.prompt).toBeNull()
  expect(sent).toEqual([])
})

const lathielText =
  'At the beginning of each end step, if you gained life this turn, distribute up to that many +1/+1 counters among any number of other target creatures.'
const lathielTables: GreTables = {
  objects: new Map([
    [100, { instanceId: 100, type: 1, grpId: 42 }],
    [106, { instanceId: 106, type: 3, grpId: 700, parentId: 100 }],
    [7, { instanceId: 7, type: 1, grpId: 43 }],
    [8, { instanceId: 8, type: 1, grpId: 44 }],
  ]),
  zones: new Map(),
  players: new Map(),
}
const lathielHost = () =>
  dispatchHost({
    tables: () => lathielTables,
    cardMeta: () =>
      new Map([
        [
          42,
          {
            grpId: 42,
            name: 'Lathiel, the Bounteous Dawn',
            abilities: { 700: { text: lathielText } },
          },
        ],
        [43, { grpId: 43, name: 'Grizzly Bears' }],
        [44, { grpId: 44, name: 'Giant Spider' }],
      ]),
  })

test('a count asked by a distributing ability names what it counts; a card source keeps X', () => {
  const ask = (sourceId: number): GREToClientMessage => ({
    type: 43,
    msgId: 30 + sourceId,
    gameStateId: 12,
    prompt: { promptId: 51, parameters: [{ parameterName: 'CardId', numberValue: 100 }] },
    numericInputReq: { numericInputType: 1, minValue: 2, maxValue: 4, stepSize: 1, sourceId },
  })
  const dispatch = new GreDispatch(lathielHost())
  dispatch.applyFamilyRequest(ask(106))
  expect(dispatch.prompt).toMatchObject({
    kind: 'numericInput',
    message: 'Choose the number of +1/+1 counters for Lathiel, the Bounteous Dawn',
    unit: '+1/+1 counters',
    instruction: 'Choose from 2 to 4 +1/+1 counters. Use minus and plus to change the number.',
  })
  // Forge's own question for a division says less than the ability does.
  const bare = ask(106)
  bare.numericInputReq!.numericInputType = 2
  bare.prompt!.parameters!.push({
    parameterName: 'instruction',
    type: 1,
    stringValue: 'How many?',
  })
  dispatch.applyFamilyRequest(bare)
  expect(dispatch.prompt).toMatchObject({
    message: 'Choose the number of +1/+1 counters for Lathiel, the Bounteous Dawn',
  })
  // An engine that names only the card: the text of the card is not read for the count.
  dispatch.applyFamilyRequest(ask(100))
  expect(dispatch.prompt).toMatchObject({
    message: 'Choose X for Lathiel, the Bounteous Dawn',
    instruction: 'Choose X from 2 to 4. Use minus and plus to change the amount.',
  })
  expect(dispatch.prompt).not.toHaveProperty('unit')
})
