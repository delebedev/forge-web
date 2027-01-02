import type { PromptView } from '@engine/state/gre-prompt-types'
import { promptInstruction } from '@engine/state/gre-prompt-view'
import { paymentInstruction } from './payment'
import { viewFor } from '@engine/testing/prompt-test-harness'
import { expect, test } from 'bun:test'
import { GreDispatch } from '../gre-dispatch'
import {
  bindingFor,
  dispatchHost,
  encodedPromptHarness,
  decodeGre,
} from '@engine/testing/prompt-test-harness'
import {
  ActionType,
  AllowCancel,
  ManaColor,
  type Action,
  type ClientToGREMessage,
  type PayCostsReq,
} from '@engine/generated/gre'
import type { GreTables } from '@engine/state/gre-tables'
import type { CardMeta } from '@engine/state/gre-view-types'

test('payment actions preserve the request envelope and exact server action', async () => {
  const sent: Array<{ type: string; payload: ClientToGREMessage; generation: number }> = []
  const rawAction: Action = {
    actionType: 12,
    instanceId: 101,
    grpId: 201,
    facetId: 301,
    abilityGrpId: 401,
    manaPaymentOptions: [
      {
        optionIndex: 2,
        mana: [{ manaId: 7, abilityGrpId: 401, color: 1, count: 1 }],
        haveReplacementsBeenApplied: true,
      },
    ],
  }
  const tables: GreTables = {
    objects: new Map([[101, { instanceId: 101, grpId: 201 }]]),
    zones: new Map(),
    players: new Map(),
  }
  const dispatch = new GreDispatch(
    dispatchHost({
      sessionGeneration: () => 9,
      tables: () => tables,
      cardMeta: () => new Map([[201, { grpId: 201, name: 'Ornithopter' }]]),
      sendGreResponse: (type, payload, generation) => {
        sent.push({ type, payload, generation })
        return Promise.resolve(true)
      },
    }),
  )

  dispatch.applyFamilyRequest({
    type: 22,
    msgId: 69,
    gameStateId: 79,
    selectNReq: { ids: [1], minSel: 1, maxSel: 1, listType: 1 },
  })
  dispatch.applyFamilyRequest({
    type: 36,
    msgId: 70,
    gameStateId: 80,
    payCostsReq: { paymentActions: { actions: [rawAction] }, paymentSelection: { ids: [7] } },
  })
  dispatch.refreshPendingPrompts()
  const candidate = viewFor(dispatch, 'payCosts').payCostCandidates![0]!
  expect(dispatch.prompt).toMatchObject({
    kind: 'payCosts',
    waiting: false,
    payCostCandidates: [{ name: 'Ornithopter', instanceId: 101 }],
  })
  expect(await bindingFor(dispatch, 'payCosts').controls.pay(candidate)).toBe(true)
  expect(dispatch.prompt).toMatchObject({ kind: 'payCosts', waiting: true })
  expect(await bindingFor(dispatch, 'payCosts').controls.pay(candidate)).toBe(false)
  expect(sent[0]).toEqual({
    type: 'PerformActionResp_097b',
    generation: 9,
    payload: { gameStateId: 80, respId: 70, performActionResp: { actions: [rawAction] } },
  })

  dispatch.applyFamilyRequest({
    type: 36,
    msgId: 71,
    gameStateId: 81,
    payCostsReq: { paymentActions: { actions: [] }, paymentSelection: { ids: [] } },
  })
  expect(await bindingFor(dispatch, 'payCosts').controls.finish()).toBe(true)
  expect(dispatch.prompt).toMatchObject({ kind: 'payCosts', waiting: true })
  expect(sent[1]).toEqual({
    type: 'PerformActionResp_097b',
    generation: 9,
    payload: { gameStateId: 81, respId: 71, performActionResp: { actions: [{ actionType: 5 }] } },
  })
  expect(dispatch.prompt).toMatchObject({ waiting: true })
  dispatch.retireFamilyStateWait()
  expect(dispatch.prompt).toBeNull()
})

test('GatherCounters stages bounded source amounts and sends the exact effect-cost response', async () => {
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
      cardMeta: () =>
        new Map([
          [201, { grpId: 201, name: 'Hopeful Initiate' }],
          [202, { grpId: 202, name: 'Backup Agent' }],
        ]),
      sendGreResponse: (type, payload) => {
        sent.push({ type, payload })
        return Promise.resolve(true)
      },
    }),
  )

  dispatch.applyFamilyRequest({
    type: 36,
    msgId: 49,
    gameStateId: 59,
    payCostsReq: {
      paymentActions: {},
      effectCostReq: {
        effectCostType: 5,
        gatherReq: {
          destinationId: 300,
          amountToGather: 2,
          sources: [
            { sourceId: 101, maxAmount: 1 },
            { sourceId: 102, maxAmount: 2 },
          ],
        },
      },
    },
  })

  expect(dispatch.prompt).toMatchObject({
    kind: 'payCosts',
    message: 'Remove counters',
    amountToGather: 2,
    canSubmit: false,
    gatherCounterCandidates: [
      { instanceId: 101, name: 'Hopeful Initiate', amount: 0, minAmount: 0, maxAmount: 1 },
      { instanceId: 102, name: 'Backup Agent', amount: 0, minAmount: 0, maxAmount: 2 },
    ],
  })
  expect(await bindingFor(dispatch, 'payCosts').controls.finish()).toBe(false)
  bindingFor(dispatch, 'payCosts').controls.adjust(
    viewFor(dispatch, 'payCosts').gatherCounterCandidates![0]!,
    1,
  )
  bindingFor(dispatch, 'payCosts').controls.adjust(
    viewFor(dispatch, 'payCosts').gatherCounterCandidates![0]!,
    1,
  )
  expect(dispatch.prompt).toMatchObject({
    canSubmit: false,
    gatherCounterCandidates: [{ amount: 1 }, { amount: 0 }],
  })
  bindingFor(dispatch, 'payCosts').controls.adjust(
    viewFor(dispatch, 'payCosts').gatherCounterCandidates![1]!,
    1,
  )
  expect(dispatch.prompt).toMatchObject({ canSubmit: true })
  await bindingFor(dispatch, 'payCosts').controls.submit()

  expect(sent).toEqual([
    {
      type: 'EffectCostResp_097b',
      payload: {
        gameStateId: 59,
        respId: 49,
        effectCostResp: {
          effectCostType: 5,
          gatherResp: {
            gatherings: [
              { instanceId: 101, amount: 1 },
              { instanceId: 102, amount: 1 },
            ],
          },
        },
      },
    },
  ])
  expect(dispatch.prompt).toMatchObject({ waiting: true })
  dispatch.retireFamilyStateWait()
  expect(dispatch.prompt).toBeNull()
})

test('GatherCounters cancel restores after rejection and keeps the exact request envelope', async () => {
  let accepted = false
  const sent: { type: string; payload: ClientToGREMessage }[] = []
  const dispatch = new GreDispatch(
    dispatchHost({
      sendGreResponse: (type, payload) => {
        sent.push({ type, payload })
        return Promise.resolve(accepted)
      },
    }),
  )
  dispatch.applyFamilyRequest({
    type: 36,
    msgId: 50,
    gameStateId: 60,
    payCostsReq: {
      paymentActions: {},
      effectCostReq: {
        effectCostType: 5,
        gatherReq: {
          amountToGather: 2,
          sources: [{ sourceId: 101, maxAmount: 2 }],
        },
      },
    },
  })

  await bindingFor(dispatch, 'payCosts').controls.cancel()
  expect(dispatch.prompt).toMatchObject({ kind: 'payCosts', waiting: false, canSubmit: false })
  expect(sent).toEqual([{ type: 'CancelActionReq_097b', payload: { gameStateId: 60, respId: 50 } }])

  accepted = true
  sent.length = 0
  await bindingFor(dispatch, 'payCosts').controls.cancel()
  expect(sent).toEqual([{ type: 'CancelActionReq_097b', payload: { gameStateId: 60, respId: 50 } }])
  expect(dispatch.prompt).toMatchObject({ waiting: true })
  dispatch.retireFamilyStateWait()
  expect(dispatch.prompt).toBeNull()
})

test('real codec preserves offered payment descriptor and distinct gather abort correlation', async () => {
  const h = encodedPromptHarness()
  const action: Action = {
    actionType: 12,
    instanceId: 101,
    grpId: 201,
    abilityGrpId: 401,
    facetId: 301,
    manaPaymentOptions: [
      {
        optionIndex: 2,
        mana: [{ manaId: 7, abilityGrpId: 401, color: 1, count: 1 }],
        haveReplacementsBeenApplied: true,
      },
    ],
  }
  h.owner.applyFamilyRequest({
    type: 36,
    msgId: 70,
    gameStateId: 80,
    payCostsReq: { paymentActions: { actions: [action] } },
  })
  const bound = bindingFor(h.owner, 'payCosts')
  expect(
    await bound.controls.pay({ ...bound.view.payCostCandidates![0]!, abilityGrpId: 402 }),
  ).toBe(false)
  expect(await bound.controls.pay(bound.view.payCostCandidates![0]!)).toBe(true)
  expect(await decodeGre(h.sent[0])).toMatchObject({
    gameStateId: 80,
    respId: 70,
    performActionResp: { actions: [action] },
  })
  h.owner.rejectPromptResponse()
  expect(await bound.controls.finish()).toBe(true)
  expect(await decodeGre(h.sent[1])).toMatchObject({
    gameStateId: 80,
    respId: 70,
    performActionResp: { actions: [{ actionType: 5 }] },
  })
  h.owner.applyFamilyRequest({
    type: 36,
    msgId: 71,
    gameStateId: 81,
    payCostsReq: {
      effectCostReq: {
        effectCostType: 5,
        gatherReq: {
          destinationId: 300,
          amountToGather: 2,
          sources: [{ sourceId: 101, minAmount: 1, maxAmount: 2 }],
        },
      },
    },
  })
  const gather = bindingFor(h.owner, 'payCosts')
  expect(gather.controls.adjust(gather.view.gatherCounterCandidates![0]!, -1)).toBe(false)
  expect(await gather.controls.submit()).toBe(false)
  expect(
    gather.controls.adjust(
      { ...gather.view.gatherCounterCandidates![0]!, amount: 50, maxAmount: 100 },
      1,
    ),
  ).toBe(true)
  expect(await gather.controls.submit()).toBe(true)
  expect(await decodeGre(h.sent[2])).toMatchObject({
    gameStateId: 81,
    respId: 71,
    effectCostResp: {
      effectCostType: 5,
      gatherResp: { gatherings: [{ instanceId: 101, amount: 2 }] },
    },
  })
  h.owner.rejectPromptResponse()
  expect(await gather.controls.cancel()).toBe(true)
  const abort = await decodeGre(h.sent[3])
  expect(abort).toMatchObject({ gameStateId: 81, respId: 71 })
  expect(abort['effectCostResp']).toBeUndefined()
})

test('gather instruction retains the selected total in shared prompt chrome', () => {
  expect(
    promptInstruction(
      ((view: Extract<PromptView, { kind: 'payCosts' }>) => ({
        ...view,
        instruction: paymentInstruction(view),
      }))({
        kind: 'payCosts',
        interactionKey: 15,
        message: 'Remove counters',
        amountToGather: 2,
        gatherCounterCandidates: [
          {
            interactionKey: 15,
            instanceId: 101,
            grpId: 201,
            name: 'Hopeful Initiate',
            minAmount: 0,
            maxAmount: 1,
            amount: 1,
          },
        ],
      }),
    ),
  ).toContain('1 of 2 counters selected')
})

function optionalPaymentDispatch(
  allowCancel: AllowCancel,
  abilityOnStack = true,
  objectId = 50,
  actions: Action[] = [{ actionType: 4, instanceId: 70, grpId: 71, abilityGrpId: 1001 }],
  count = 2,
  below: number[] = [],
) {
  const sent: { type: string; payload: ClientToGREMessage }[] = []
  const tables: GreTables = {
    objects: new Map([
      [50, { instanceId: 50, grpId: 500, type: 1, zoneId: 28 }],
      [61, { instanceId: 61, grpId: 501, type: 1, zoneId: 27 }],
      [80, { instanceId: 80, grpId: 502, type: 1, zoneId: 28 }],
      [81, { instanceId: 81, grpId: 503, type: 1, zoneId: 28 }],
      [82, { instanceId: 82, grpId: 504, type: 1, zoneId: 28 }],
      [83, { instanceId: 83, grpId: 505, type: 1, zoneId: 28 }],
      [84, { instanceId: 84, grpId: 506, type: 1, zoneId: 28 }],
      [85, { instanceId: 85, grpId: 508, type: 1, zoneId: 28 }],
      [86, { instanceId: 86, grpId: 509, type: 1, zoneId: 28 }],
      [87, { instanceId: 87, grpId: 510, type: 1, zoneId: 28 }],
      [88, { instanceId: 88, grpId: 511, type: 1, zoneId: 28 }],
      ...(abilityOnStack
        ? [[60, { instanceId: 60, grpId: 900, type: 3, zoneId: 27, parentId: 50 }] as const]
        : []),
    ]),
    zones: new Map([
      [
        27,
        {
          zoneId: 27,
          type: 4,
          ownerSeatId: 0,
          objectInstanceIds: abilityOnStack ? [60, ...below] : below,
        },
      ],
      [28, { zoneId: 28, type: 3, ownerSeatId: 0, objectInstanceIds: [50] }],
    ]),
    players: new Map(),
  }
  const dispatch = new GreDispatch(
    dispatchHost({
      tables: () => tables,
      cardMeta: () =>
        new Map<number, CardMeta>([
          [
            500,
            {
              grpId: 500,
              name: 'Smothering Tithe',
              abilities: {
                900: {
                  text: 'Whenever an opponent draws a card, that player may pay {2}. If the player doesn’t, you create a Treasure token.',
                },
              },
            },
          ],
          [501, { grpId: 501, name: 'Mana Leak', rulesText: 'Counter unless they pay {3}.' }],
          [
            502,
            {
              grpId: 502,
              name: 'Azorius Signet',
              abilities: { 1010: { tapsSource: true, text: 'Add {W}{U}.' } },
            },
          ],
          [
            503,
            {
              grpId: 503,
              name: 'Prismite',
              abilities: { 1011: { text: '{2}: Add one mana of any color.' } },
            },
          ],
          [504, { grpId: 504, name: 'Island' }],
          [511, { grpId: 511, name: 'Breeding Pool' }],
          [
            505,
            {
              grpId: 505,
              name: 'Boros Signet',
              rulesText: '{1}, {T}: Add {R}{W}.',
              abilities: { 1012: { tapsSource: true, text: 'Add {R}{W}.' } },
            },
          ],
          [506, { grpId: 506, name: 'Syndic of Tithes' }],
          [
            510,
            {
              grpId: 510,
              name: 'Treasure',
              abilities: {
                1017: {
                  text: 'Add one mana of any color.',
                  tapsSource: true,
                  otherActivationCost: 'Sacrifice this token',
                },
              },
            },
          ],
          [
            509,
            {
              grpId: 509,
              name: 'Heart of Ramos',
              abilities: {
                1015: { text: 'Add {R}.', tapsSource: true },
                1016: { text: 'Add {R}.', otherActivationCost: 'Sacrifice this permanent' },
              },
            },
          ],
          [
            507,
            {
              grpId: 507,
              name: 'Cryptolith Rite',
              rulesText: 'Creatures you control have "{T}: Add one mana of any color."',
              abilities: { 1013: { tapsSource: true, text: 'Add one mana of any color.' } },
            },
          ],
          [
            508,
            {
              grpId: 508,
              name: 'Chromatic Lantern',
              rulesText:
                'Lands you control have "{T}: Add one mana of any color."\n{T}: Add one mana of any color.',
              abilities: { 1014: { tapsSource: true, text: 'Add one mana of any color.' } },
            },
          ],
        ]),
      sendGreResponse: (type, payload) => {
        sent.push({ type, payload })
        return Promise.resolve(true)
      },
    }),
  )
  dispatch.applyFamilyRequest({
    type: 36,
    msgId: 90,
    gameStateId: 91,
    allowCancel,
    prompt: { promptId: 11, parameters: [{ parameterName: 'Cost', type: 3, stringValue: 'o2' }] },
    payCostsReq: {
      manaCost: count ? [{ color: [7], count, objectId }] : [],
      paymentActions: {
        actions,
      },
      autoTapActionsReq: {},
    },
  })
  dispatch.refreshPendingPrompts()
  return { dispatch, sent }
}

test('an optional payment names its cost and source and explains what declining does', () => {
  const { dispatch } = optionalPaymentDispatch(AllowCancel.Continue)
  expect(viewFor(dispatch, 'payCosts')).toMatchObject({
    message: 'Pay {2} for Smothering Tithe?',
    source: { instanceId: 50, name: 'Smothering Tithe' },
    optional: { cost: '{2}', declineLabel: 'Don’t pay' },
    instruction:
      'Whenever an opponent draws a card, that player may pay {2}. If the player doesn’t, you create a Treasure token.',
  })
})

test('an optional payment for a trigger on the stack is named by its card and explains the trigger', () => {
  const { dispatch } = optionalPaymentDispatch(AllowCancel.Continue, true, 60)
  expect(viewFor(dispatch, 'payCosts')).toMatchObject({
    message: 'Pay {2} for Smothering Tithe?',
    source: { instanceId: 50, name: 'Smothering Tithe' },
    instruction: expect.stringContaining('that player may pay {2}'),
  })
})

test('an optional payment offers each mana source, by colour, and sends the one chosen', async () => {
  const tower: Action = {
    actionType: 4,
    instanceId: 72,
    grpId: 73,
    abilityGrpId: 1005,
    manaPaymentOptions: [{ mana: [{ color: 1 }] }, { mana: [{ color: 3 }] }],
    manaSelections: [
      { instanceId: 72, selectionCount: 1, options: [{ selectedColor: 1 }, { selectedColor: 3 }] },
    ],
  }
  const swamp: Action = { actionType: 4, instanceId: 70, grpId: 71, abilityGrpId: 1003 }
  const { dispatch, sent } = optionalPaymentDispatch(AllowCancel.Continue, true, 60, [
    swamp,
    { ...swamp, instanceId: 74 },
    tower,
  ])
  const candidates = viewFor(dispatch, 'payCosts').payCostCandidates!
  expect(candidates.map(({ instanceId, manaColor }) => [instanceId, manaColor])).toEqual([
    [70, undefined],
    [74, undefined],
    [72, 1],
    [72, 3],
  ])
  expect(await bindingFor(dispatch, 'payCosts').controls.pay(candidates[3]!)).toBe(true)
  expect(sent).toEqual([
    {
      type: 'PerformActionResp_097b',
      payload: {
        gameStateId: 91,
        respId: 90,
        performActionResp: {
          actions: [
            {
              ...tower,
              manaPaymentOptions: [{ mana: [{ color: 3 }] }],
              manaSelections: [
                { instanceId: 72, selectionCount: 1, options: [{ selectedColor: 3 }] },
              ],
            },
          ],
        },
      },
    },
  ])
})

test('a casting payment binds a permanent’s helper and mana options to their original actions', async () => {
  const helper: Action = {
    actionType: ActionType.MakePayment,
    instanceId: 87,
    grpId: 510,
    abilityGrpId: 1017,
  }
  const colors = [ManaColor.Red, ManaColor.Blue]
  const mana: Action = {
    ...helper,
    actionType: ActionType.ActivateMana,
    uniqueAbilityId: 31,
    manaPaymentOptions: colors.map((color, index) => ({
      optionIndex: index + 1,
      mana: [{ color, manaId: index + 10 }],
    })),
    manaSelections: [
      {
        instanceId: 87,
        selectionCount: 1,
        options: colors.map((selectedColor) => ({ selectedColor })),
      },
    ],
  }
  const other = { ...mana, uniqueAbilityId: 32 }
  for (const actions of [
    [helper, mana, other],
    [other, mana, helper],
  ]) {
    for (const payAsHelper of [true, false]) {
      const { dispatch, sent } = optionalPaymentDispatch(AllowCancel.Abort, true, 60, actions)
      const { view, controls } = bindingFor(dispatch, 'payCosts')
      const help = view.payCostCandidates!.find((c) => c.actionType === ActionType.MakePayment)!
      const blue = view.payCostCandidates!.find(
        (c) => c.actionIndex === 1 && c.manaColor === ManaColor.Blue,
      )!
      expect(help.name).toBe('Use Treasure as a helper')
      expect(blue.name).toBe('Tap Treasure for blue · Sacrifice this token')
      expect(await controls.pay({ ...help, actionIndex: blue.actionIndex })).toBe(false)
      expect(await controls.pay({ ...blue, actionIndex: actions.indexOf(other) })).toBe(false)
      expect(sent).toEqual([])
      expect(await controls.pay(payAsHelper ? help : blue)).toBe(true)
      expect(sent[0]?.payload.performActionResp?.actions).toEqual([
        payAsHelper
          ? helper
          : {
              ...mana,
              manaPaymentOptions: [mana.manaPaymentOptions![1]],
              manaSelections: [
                { instanceId: 87, selectionCount: 1, options: [{ selectedColor: ManaColor.Blue }] },
              ],
            },
      ])
    }
  }
})

const redOrBlue = [ManaColor.Red, ManaColor.Blue].map((color, index): Action => ({
  actionType: 4,
  instanceId: 50,
  grpId: 500,
  abilityGrpId: 2010 + index,
  manaPaymentOptions: [{ mana: [{ color }] }],
  manaSelections: [{ instanceId: 50, selectionCount: 1, options: [{ selectedColor: color }] }],
}))

test('identical outputs keep their costs and exact payment actions in either order', async () => {
  const tap: Action = {
    actionType: ActionType.ActivateMana,
    instanceId: 86,
    grpId: 509,
    abilityGrpId: 1015,
  }
  const sacrifice = { ...tap, abilityGrpId: 1016 }
  for (const actions of [
    [tap, sacrifice],
    [sacrifice, tap],
  ]) {
    const { dispatch, sent } = optionalPaymentDispatch(AllowCancel.Continue, true, 60, actions)
    const choices = viewFor(dispatch, 'payCosts').payCostCandidates!
    expect(choices.find((c) => c.abilityGrpId === 1015)?.name).toBe('Tap Heart of Ramos')
    const selected = choices.find((c) => c.name === 'Heart of Ramos · Sacrifice this permanent')!
    expect(selected).toBeDefined()
    expect(await bindingFor(dispatch, 'payCosts').controls.pay(selected)).toBe(true)
    expect(sent[0]?.payload.performActionResp?.actions).toEqual([sacrifice])
  }
})

test('a Treasure payment keeps both source costs on every color', () => {
  const colors = [ManaColor.Red, ManaColor.Blue]
  const treasure = {
    actionType: ActionType.ActivateMana,
    instanceId: 87,
    grpId: 510,
    abilityGrpId: 1017,
    manaPaymentOptions: colors.map((color) => ({ mana: [{ color }] })),
    manaSelections: [
      {
        instanceId: 87,
        selectionCount: 1,
        options: colors.map((selectedColor) => ({ selectedColor })),
      },
    ],
  }
  const { dispatch } = optionalPaymentDispatch(AllowCancel.Continue, true, 60, [treasure])
  expect(viewFor(dispatch, 'payCosts').payCostCandidates!.map((c) => c.name)).toEqual([
    'Tap Treasure for red · Sacrifice this token',
    'Tap Treasure for blue · Sacrifice this token',
  ])
})

test('a source with one mana ability for each colour names the colour of each', () => {
  const { dispatch } = optionalPaymentDispatch(AllowCancel.Continue, true, 60, redOrBlue)
  expect(viewFor(dispatch, 'payCosts').payCostCandidates!.map(({ name }) => name)).toEqual([
    'Use Smothering Tithe for red',
    'Use Smothering Tithe for blue',
  ])
})

test('an optional payment floating mana covers still names what resolves, and offers no more mana', () => {
  const { dispatch } = optionalPaymentDispatch(AllowCancel.Continue, true, 60, redOrBlue, 0, [61])
  expect(viewFor(dispatch, 'payCosts')).toMatchObject({
    message: 'Pay this cost for Smothering Tithe?',
    source: { instanceId: 50, name: 'Smothering Tithe' },
    instruction: expect.stringContaining('that player may pay {2}'),
    payCostCandidates: [],
  })
})

test('an optional payment for a resolving spell shows the text of the spell', () => {
  const { dispatch } = optionalPaymentDispatch(AllowCancel.Continue, false, 0, [], 0, [61])
  expect(viewFor(dispatch, 'payCosts')).toMatchObject({
    message: 'Pay this cost for Mana Leak?',
    instruction: 'Counter unless they pay {3}.',
  })
})

const signet: Action = {
  actionType: ActionType.ActivateMana,
  instanceId: 80,
  grpId: 502,
  abilityGrpId: 1010,
}

test('a Signet shows the offered price instead of its printed {1}, even when made free', () => {
  const taxed = { ...signet, manaCost: [{ color: [ManaColor.Generic], count: 3 }] }
  const { dispatch } = optionalPaymentDispatch(AllowCancel.Continue, true, 60, [taxed])
  expect(viewFor(dispatch, 'payCosts').payCostCandidates![0]!.name).toBe(
    'Pay {3} and tap Azorius Signet',
  )
  const free = optionalPaymentDispatch(AllowCancel.Continue, true, 60, [signet])
  expect(viewFor(free.dispatch, 'payCosts').payCostCandidates![0]!.name).toBe('Tap Azorius Signet')
})

test('a mana source that costs mana to use says so, and says whether it taps', () => {
  const { dispatch } = optionalPaymentDispatch(AllowCancel.Continue, true, 60, [
    { ...signet, manaCost: [{ color: [ManaColor.Generic], count: 1 }] },
    {
      actionType: ActionType.ActivateMana,
      instanceId: 81,
      grpId: 503,
      abilityGrpId: 1011,
      manaCost: [{ color: [ManaColor.Generic], count: 2 }],
    },
    { actionType: ActionType.ActivateMana, instanceId: 82, grpId: 504 },
    {
      actionType: ActionType.ActivateMana,
      instanceId: 83,
      grpId: 505,
      abilityGrpId: 1012,
      manaCost: [{ color: [ManaColor.Generic], count: 3 }],
    },
  ])
  expect(viewFor(dispatch, 'payCosts').payCostCandidates!.map(({ name }) => name)).toEqual([
    'Pay {1} and tap Azorius Signet',
    'Pay {2} to use Prismite',
    'Use Island',
    'Pay {3} and tap Boros Signet',
  ])
})

test('both intrinsic mana abilities tap a dual land with no ability metadata loaded', () => {
  const { dispatch } = optionalPaymentDispatch(AllowCancel.Continue, true, 60, [
    {
      actionType: ActionType.ActivateMana,
      instanceId: 88,
      grpId: 511,
      abilityGrpId: 1002,
      manaPaymentOptions: [{ mana: [{ color: ManaColor.Blue }] }],
      manaSelections: [
        { instanceId: 88, selectionCount: 1, options: [{ selectedColor: ManaColor.Blue }] },
      ],
    },
    {
      actionType: ActionType.ActivateMana,
      instanceId: 88,
      grpId: 511,
      abilityGrpId: 1005,
      manaPaymentOptions: [{ mana: [{ color: ManaColor.Green }] }],
      manaSelections: [
        { instanceId: 88, selectionCount: 1, options: [{ selectedColor: ManaColor.Green }] },
      ],
    },
  ])
  expect(viewFor(dispatch, 'payCosts').payCostCandidates!.map(({ name }) => name)).toEqual([
    'Tap Breeding Pool for blue',
    'Tap Breeding Pool for green',
  ])
})

test('the ability ID supplies the tap cost for granted and printed abilities', () => {
  const { dispatch } = optionalPaymentDispatch(AllowCancel.Continue, true, 60, [
    {
      actionType: ActionType.ActivateMana,
      instanceId: 84,
      grpId: 506,
      abilityGrpId: 1013,
      manaCost: [{ color: [ManaColor.Generic], count: 2 }],
    },
    {
      actionType: ActionType.ActivateMana,
      instanceId: 85,
      grpId: 508,
      abilityGrpId: 1014,
      manaCost: [{ color: [ManaColor.Generic], count: 2 }],
    },
  ])
  expect(viewFor(dispatch, 'payCosts').payCostCandidates!.map(({ name }) => name)).toEqual([
    'Pay {2} and tap Syndic of Tithes',
    'Pay {2} and tap Chromatic Lantern',
  ])
})

test('declining an optional payment cancels without a respId; paying finishes the request', async () => {
  const declined = optionalPaymentDispatch(AllowCancel.Continue)
  expect(await bindingFor(declined.dispatch, 'payCosts').controls.decline()).toBe(true)
  expect(declined.sent).toEqual([{ type: 'CancelActionReq_097b', payload: { gameStateId: 91 } }])

  const paid = optionalPaymentDispatch(AllowCancel.Continue)
  expect(await bindingFor(paid.dispatch, 'payCosts').controls.finish()).toBe(true)
  expect(paid.sent).toEqual([
    {
      type: 'PerformActionResp_097b',
      payload: { gameStateId: 91, respId: 90, performActionResp: { actions: [{ actionType: 5 }] } },
    },
  ])
})

test('a payment that abandons the spell on cancel is not optional and cannot be declined', async () => {
  const { dispatch, sent } = optionalPaymentDispatch(AllowCancel.Abort)
  const view = viewFor(dispatch, 'payCosts')
  expect(view.optional).toBeUndefined()
  expect(view.message).toBe('Pay costs')
  expect(await bindingFor(dispatch, 'payCosts').controls.decline()).toBe(false)
  expect(sent).toEqual([])
  expect(view.canCancel).toBe(true)
  expect(await bindingFor(dispatch, 'payCosts').controls.cancel()).toBe(true)
  expect(sent).toEqual([{ type: 'CancelActionReq_097b', payload: { gameStateId: 91 } }])
  expect(viewFor(dispatch, 'payCosts').message).toBe('Cancelling…')
})

test.each<[string, PayCostsReq]>([
  ['no cost is left', { manaCost: [], paymentActions: { actions: [{ actionType: 4 }] } }],
  ['no action is offered', { manaCost: [{ color: [7], count: 1 }], paymentActions: {} }],
])('a payment can be taken back when %s', async (_, payCostsReq) => {
  const sent: string[] = []
  const dispatch = new GreDispatch(
    dispatchHost({ sendGreResponse: (type) => (sent.push(type), Promise.resolve(true)) }),
  )
  dispatch.applyFamilyRequest({
    type: 36,
    msgId: 90,
    gameStateId: 91,
    allowCancel: AllowCancel.Abort,
    payCostsReq,
  })
  expect(viewFor(dispatch, 'payCosts')).toMatchObject({ canCancel: true, canSubmit: true })
  expect(await bindingFor(dispatch, 'payCosts').controls.cancel()).toBe(true)
  expect(sent).toEqual(['CancelActionReq_097b'])
})

test('an optional payment without its ability on the stack falls back to a generic explanation', () => {
  const { dispatch } = optionalPaymentDispatch(AllowCancel.Continue, false)
  expect(viewFor(dispatch, 'payCosts')).toMatchObject({
    message: 'Pay {2} for Smothering Tithe?',
    instruction: 'Choose whether to pay this cost.',
  })
})

test('an attack tax offers exact mana abilities and always permits returning to attackers', async () => {
  const sent: Array<{ type: string; payload: ClientToGREMessage }> = []
  const dispatch = new GreDispatch(
    dispatchHost({
      sendGreResponse: async (type, payload) => {
        sent.push({ type, payload })
        return true
      },
    }),
  )
  const ability = { actionType: ActionType.ActivateMana, instanceId: 101, abilityGrpId: 300 }
  dispatch.applyFamilyRequest({
    type: 36,
    msgId: 90,
    gameStateId: 91,
    allowCancel: AllowCancel.Abort,
    payCostsReq: {
      manaCost: [{ objectId: 1, color: [ManaColor.Generic], count: 4 }],
      paymentActions: { actions: [ability] },
    },
  })
  const prompt = viewFor(dispatch, 'payCosts')
  expect(prompt).toMatchObject({
    canCancel: true,
    canSubmit: false,
    attackCost: { remaining: '{4}' },
  })
  const payment = bindingFor(dispatch, 'payCosts').controls
  expect(await payment.finish()).toBe(false)
  expect(await payment.pay(prompt.payCostCandidates![0]!)).toBe(true)
  expect(sent[0]?.payload.performActionResp?.actions).toEqual([ability])
  dispatch.applyFamilyRequest({
    type: 36,
    msgId: 92,
    gameStateId: 93,
    allowCancel: AllowCancel.Abort,
    payCostsReq: { manaCost: [{ objectId: 1 }], paymentActions: {} },
  })
  expect(viewFor(dispatch, 'payCosts')).toMatchObject({ canCancel: true, canSubmit: true })
  expect(await bindingFor(dispatch, 'payCosts').controls.cancel()).toBe(true)
  expect(sent[1]).toEqual({ type: 'CancelActionReq_097b', payload: { gameStateId: 93 } })
})

test('an attack tax without offered mana does not claim the player can pay', async () => {
  const dispatch = new GreDispatch(dispatchHost())
  dispatch.applyFamilyRequest({
    type: 36,
    msgId: 90,
    gameStateId: 91,
    allowCancel: AllowCancel.Abort,
    payCostsReq: {
      manaCost: [{ objectId: 1, color: [ManaColor.Generic], count: 4 }],
      paymentActions: {},
    },
  })
  const view = viewFor(dispatch, 'payCosts')
  expect(view).toMatchObject({ canCancel: true, canSubmit: false })
  expect(view.instruction).toContain('No mana sources are offered here')
  expect(await bindingFor(dispatch, 'payCosts').controls.cancel()).toBe(true)
})

test('a funded attack enables Pay and finishes the request carrying the offered plan', async () => {
  const sent: Array<{ type: string; payload: ClientToGREMessage }> = []
  const dispatch = new GreDispatch(
    dispatchHost({
      sendGreResponse: async (type, payload) => {
        sent.push({ type, payload })
        return true
      },
    }),
  )
  const option = { mana: [{ manaId: 17, color: ManaColor.Green, count: 1 }] }
  dispatch.applyFamilyRequest({
    type: 36,
    msgId: 92,
    gameStateId: 93,
    allowCancel: AllowCancel.Abort,
    payCostsReq: {
      manaCost: [{ objectId: 1, color: [ManaColor.Generic], count: 1 }],
      paymentActions: {
        actions: [
          {
            actionType: ActionType.ActivateMana,
            instanceId: 101,
            abilityGrpId: 300,
            manaPaymentOptions: [option],
          },
        ],
      },
      autoTapActionsReq: {
        autoTapSolutions: [
          {
            autoTapActions: [
              { instanceId: 101, abilityGrpId: 300, manaId: 17, manaPaymentOption: option },
            ],
          },
        ],
      },
    },
  })
  const payment = bindingFor(dispatch, 'payCosts')
  expect(payment.view).toMatchObject({ canSubmit: true, attackCost: { remaining: '{1}' } })
  expect(await payment.controls.finish()).toBe(true)
  expect(sent).toEqual([
    {
      type: 'PerformActionResp_097b',
      payload: {
        gameStateId: 93,
        respId: 92,
        performActionResp: { actions: [{ actionType: ActionType.Pass }] },
      },
    },
  ])
})

test('a declined optional payment says it is declining while the game confirms', async () => {
  const { dispatch } = optionalPaymentDispatch(AllowCancel.Continue)
  await bindingFor(dispatch, 'payCosts').controls.decline()
  expect(viewFor(dispatch, 'payCosts').message).toBe('Declining payment…')
})
