import { manualTriggerOrder } from '@shared/gameplay-settings'
import { decodeGre, viewFor } from '@engine/testing/prompt-test-harness'
import { expect, test } from 'bun:test'
import {
  ActionType,
  AnnotationType,
  GameObjectType,
  Visibility,
  ZoneType,
  type AnnotationInfo,
  AutoPassOption,
  SelectionContext,
  OptionContext,
  IdType,
  OrderingType,
  GREMessageType,
  GameStage,
  MatchScope,
  PlayerStatus,
  ResultReason,
  ResultType,
  type GREToClientMessage,
} from '@engine/generated/gre'
import { FakeSource } from '../testing/fake-source'
import { diffGameState, fullGameState } from '../testing/gre-test-frames'

async function publicationHarness() {
  Object.defineProperty(globalThis, 'location', {
    configurable: true,
    value: new URL('http://localhost'),
  })
  const { GreStore } = await import('./gre-store')
  const store = new GreStore()
  const source = new FakeSource()
  source.canSend = true
  store.attachSource(source)
  return { store, source }
}

test.each([
  { affectedSeat: 2, winner: 1, reason: 'SBA_Poison' },
  { affectedSeat: 1, winner: 2, reason: 'SBA_DrawFromEmptyLib' },
])(
  'the settled result keeps the affected seat’s $reason cause',
  async ({ affectedSeat, winner, reason }) => {
    const { store, source } = await publicationHarness()
    const game = {
      scope: MatchScope.Game,
      result: ResultType.WinLoss,
      winningTeamId: winner,
      reason: ResultReason.Game,
    }
    const match = { ...game, scope: MatchScope.Match }
    const sink = source.sink!
    const results: unknown[] = []
    const unsubscribe = store.subscribe(() => {
      const { outcome, lossReasons } = store.snapshot()
      results.push({ outcome, lossReasons })
    })
    sink.onBatch({
      byteLength: 0,
      messages: [
        fullGameState(1, {}),
        diffGameState(2, {
          gameInfo: { stage: GameStage.GameOver, results: [game] },
          persistentAnnotations: [
            {
              id: 17,
              type: [AnnotationType.LossOfGame],
              affectedIds: [affectedSeat],
              details: [{ key: 'reason', valueString: [reason] }],
            },
          ],
        }),
        diffGameState(3, { gameInfo: { stage: GameStage.GameOver, results: [game, match] } }),
        { type: GREMessageType.IntermissionReq, intermissionReq: { result: match } },
      ],
    })
    expect(results.at(-1)).toMatchObject({
      outcome: { winningTeamId: winner },
      lossReasons: { [affectedSeat]: reason },
    })

    sink.onReset?.()
    sink.onBatch({
      byteLength: 0,
      messages: [fullGameState(1, { gameInfo: { stage: GameStage.GameOver, results: [game] } })],
    })
    expect(store.snapshot().lossReasons).toEqual({})
    unsubscribe()
  },
)

test('gameplay log publishes through the frame fold and clears with source reset', async () => {
  const { store, source } = await publicationHarness()
  store.seedCardMeta(new Map([[900, { grpId: 900, name: 'Shock' }]]))
  source.sink!.onBatch({
    byteLength: 0,
    messages: [fullGameState(1, { gameObjects: [{ instanceId: 100, grpId: 900, visibility: 1 }] })],
  })
  let observed = ''
  const unsubscribe = store.subscribe(() => {
    observed = store.snapshot().gameLog?.at(-1)?.text ?? ''
  })
  source.sink!.onBatch({
    byteLength: 0,
    messages: [
      diffGameState(2, {
        annotations: [
          {
            id: 1,
            type: [73],
            affectorId: 1,
            affectedIds: [100],
            details: [{ key: 'actionType', valueInt32: [1] }],
          },
        ],
      }),
    ],
  })
  expect(observed).toBe('You cast Shock.')
  source.sink!.onReset?.()
  expect(store.snapshot().gameLog).toEqual([])
  unsubscribe()
})

test('a reveal that starts and ends inside one batch stays in the log', async () => {
  const { store, source } = await publicationHarness()
  const names = ['Lay of the Land', 'Demonic Tutor', 'Forest', 'Mountain']
  store.seedCardMeta(new Map(names.map((name, i) => [201 + i, { grpId: 201 + i, name }])))
  source.sink!.onBatch({
    byteLength: 0,
    messages: [
      fullGameState(1, {
        gameObjects: [101, 102].map((instanceId) => ({
          instanceId,
          grpId: instanceId + 100,
          visibility: Visibility.Public,
        })),
      }),
      diffGameState(2, {
        gameObjects: [
          {
            instanceId: 103,
            type: GameObjectType.RevealedCard,
            visibility: Visibility.Public,
            grpId: 203,
          },
        ],
        persistentAnnotations: [
          { id: 1, type: [AnnotationType.CardRevealed], affectorId: 101, affectedIds: [103] },
        ],
      }),
      diffGameState(3, {
        diffDeletedInstanceIds: [103],
        diffDeletedPersistentAnnotationIds: [1],
      }),
      diffGameState(4, {
        gameObjects: [
          {
            instanceId: 104,
            type: GameObjectType.Card,
            grpId: 204,
            visibility: Visibility.Private,
            viewers: [1],
          },
        ],
        annotations: [
          {
            id: 2,
            type: [AnnotationType.ZoneTransfer],
            affectedIds: [102],
            details: [{ key: 'category', valueString: ['Resolve'] }],
          },
        ],
      }),
    ],
  })
  expect(store.snapshot().gameLog?.map((entry) => entry.text)).toEqual([
    'Lay of the Land reveals Forest.',
    'Demonic Tutor resolves.',
  ])
})

test('damage draft edits publish through current bound controls', async () => {
  const { store, source } = await publicationHarness()
  source.sink!.onBatch({
    byteLength: 0,
    messages: [
      {
        type: 30,
        msgId: 1,
        gameStateId: 41,
        assignDamageReq: {
          damageAssigners: [
            {
              instanceId: 100,
              totalDamage: 3,
              assignments: [{ instanceId: 200, minDamage: 0, assignedDamage: 0 }],
            },
          ],
        },
      },
    ],
  })
  const binding = store.bindPrompt(store.prompt)
  if (binding?.kind !== 'assignDamage' || !binding.controls) {
    throw new Error('Expected damage controls')
  }
  let publications = 0
  const unsubscribe = store.subscribe(() => {
    publications += 1
  })
  expect(
    binding.controls.adjust(
      binding.view.damageAssigners[0]!,
      binding.view.damageAssigners[0]!.assignments[0]!,
      1,
    ),
  ).toBe(true)
  expect(viewFor(store, 'assignDamage').damageAssigners?.[0]?.assignedTotal).toBe(1)
  expect(publications).toBe(1)
  unsubscribe()
})
test('iterative selection publishes its waiting state before encoding finishes', async () => {
  const { store, source } = await publicationHarness()
  source.sink!.onBatch({
    byteLength: 0,
    messages: [
      {
        type: 34,
        gameStateId: 58,
        msgId: 40,
        selectTargetsReq: {
          targets: [
            {
              targetIdx: 7,
              minTargets: 1,
              maxTargets: 1,
              selectedTargets: 0,
              targets: [{ targetInstanceId: 2, legalAction: 1 }],
            },
          ],
        },
      },
    ],
  })
  let publishedWaiting = false
  const unsubscribe = store.subscribe(() => {
    publishedWaiting ||= store.prompt?.waiting === true
  })

  const binding = store.bindPrompt(store.prompt)
  if (binding?.kind !== 'targets' || !binding.controls) {
    throw new Error('Expected target binding')
  }
  const pending = binding.controls.choose(binding.view.candidates[0]!)
  expect(publishedWaiting).toBe(true)
  await pending
  unsubscribe()
})

test('blocker selection publishes its waiting state before encoding finishes', async () => {
  const { store, source } = await publicationHarness()
  source.sink!.onBatch({
    byteLength: 0,
    messages: [
      {
        type: 28,
        gameStateId: 58,
        msgId: 40,
        declareBlockersReq: {
          blockers: [
            { blockerInstanceId: 2, attackerInstanceIds: [3], selectedAttackerInstanceIds: [] },
          ],
        },
      },
    ],
  })
  let publishedWaiting = false
  const unsubscribe = store.subscribe(() => {
    publishedWaiting ||= store.prompt?.waiting === true
  })

  const binding = store.bindPrompt(store.prompt)
  if (binding?.kind !== 'blockers' || !binding.controls) {
    throw new Error('Expected blockers controls')
  }
  const pending = binding.controls.choose(binding.view.blockers[0]!, 3)
  expect(publishedWaiting).toBe(true)
  await pending
  unsubscribe()
})

test('automatic target submit publishes its recovered retry state after send failure', async () => {
  const { store, source } = await publicationHarness()
  source.sink!.onBatch({
    byteLength: 0,
    messages: [
      {
        type: 34,
        gameStateId: 58,
        msgId: 40,
        selectTargetsReq: {
          targets: [
            {
              targetIdx: 7,
              minTargets: 1,
              maxTargets: 1,
              selectedTargets: 0,
              targets: [{ targetInstanceId: 2, legalAction: 1 }],
            },
          ],
        },
      },
    ],
  })
  const binding = store.bindPrompt(store.prompt)
  if (binding?.kind !== 'targets' || !binding.controls) {
    throw new Error('Expected target binding')
  }
  await binding.controls.choose(binding.view.candidates[0]!)
  source.failSends = true
  const observed: Array<boolean | undefined> = []
  const unsubscribe = store.subscribe(() => observed.push(store.prompt?.waiting))

  source.sink!.onBatch({
    byteLength: 0,
    messages: [
      {
        type: 34,
        gameStateId: 59,
        msgId: 41,
        selectTargetsReq: {
          targets: [
            {
              targetIdx: 7,
              minTargets: 1,
              maxTargets: 1,
              selectedTargets: 1,
              targets: [{ targetInstanceId: 2, legalAction: 2 }],
            },
          ],
        },
      },
    ],
  })
  await Bun.sleep(0)

  expect(observed).toEqual([true, true, false])
  expect(store.prompt).toMatchObject({ waiting: false, canSubmit: true })
  unsubscribe()
})
test('a rejected casting response publishes the released submit lock', async () => {
  const { store, source } = await publicationHarness()
  source.failSends = true
  source.sink!.onBatch({
    byteLength: 0,
    messages: [
      {
        type: 46,
        gameStateId: 1,
        msgId: 7,
        castingTimeOptionsReq: {
          castingTimeOptionReq: [{ ctoId: 9, castingTimeOptionType: 1, grpId: 42 }],
        },
      },
    ],
  })

  const submitting: boolean[] = []
  const unsubscribe = store.subscribe(() => {
    submitting.push(store.snapshot().prompt?.waiting ?? false)
  })

  const bound = store.bindPrompt(store.prompt)
  if (bound?.kind !== 'castingOptions' || !bound.controls) {
    throw new Error('Expected casting controls')
  }
  expect(bound.controls.chooseCastingOption(bound.view.castingOptions[0]!)).rejects.toThrow(
    'send failed',
  )

  expect(submitting).toEqual([true, false])
  unsubscribe()
})

test('a player who leaves is no longer asked, and one who stays still is', async () => {
  const { store, source } = await publicationHarness()
  const deliver = (message: GREToClientMessage) =>
    source.sink!.onBatch({ byteLength: 0, messages: [message] })
  const seatLeaves = (gameStateId: number, systemSeatNumber: number) =>
    deliver({
      type: 1,
      gameStateId,
      gameStateMessage: {
        type: 2,
        gameStateId,
        players: [{ systemSeatNumber, status: PlayerStatus.Removed }],
      },
    })
  deliver({
    type: 46,
    gameStateId: 1,
    msgId: 7,
    castingTimeOptionsReq: {
      castingTimeOptionReq: [
        { ctoId: 1, castingTimeOptionType: 9, selectManaTypeReq: { manaColors: [3, 6] } },
      ],
    },
  })
  seatLeaves(2, store.viewerSeatId + 1)
  expect(store.prompt?.kind).toBe('castingOptions')
  seatLeaves(3, store.viewerSeatId)
  expect(store.prompt).toBeNull()
})

test('damage submission publishes retirement and late confirmation preserves its successor', async () => {
  const { store, source } = await publicationHarness()
  source.sink!.onBatch({
    byteLength: 0,
    messages: [
      {
        type: 30,
        msgId: 1,
        gameStateId: 41,
        assignDamageReq: {
          damageAssigners: [
            {
              instanceId: 100,
              totalDamage: 3,
              assignments: [
                { instanceId: 200, minDamage: 2, assignedDamage: 2 },
                { instanceId: 201, minDamage: 1, assignedDamage: 1 },
              ],
            },
          ],
        },
      },
    ],
  })
  expect(store.prompt).toMatchObject({ kind: 'assignDamage' })
  let retired = false
  const unsubscribe = store.subscribe(() => {
    retired ||= store.prompt === null
  })
  const binding = store.bindPrompt(store.prompt)
  if (binding?.kind !== 'assignDamage' || !binding.controls) {
    throw new Error('Expected damage controls')
  }
  expect(await binding.controls.submit()).toBe(true)
  expect(store.prompt).toBeNull()
  expect(retired).toBe(true)
  source.sink!.onBatch({
    byteLength: 0,
    messages: [
      {
        type: 30,
        msgId: 3,
        gameStateId: 42,
        assignDamageReq: {
          damageAssigners: [
            {
              instanceId: 100,
              totalDamage: 1,
              assignments: [{ instanceId: 200, assignedDamage: 1 }],
            },
          ],
        },
      },
    ],
  })
  const successor = store.prompt
  source.sink!.onBatch({ byteLength: 0, messages: [{ type: 31, msgId: 2, gameStateId: 41 }] })
  expect(store.prompt).toBe(successor)

  unsubscribe()
})

test('selection edits publish through current bound controls', async () => {
  const { store, source } = await publicationHarness()
  source.sink!.onBatch({
    byteLength: 0,
    messages: [
      { type: 22, msgId: 7, gameStateId: 8, selectNReq: { ids: [5], minSel: 1, maxSel: 1 } },
    ],
  })
  const binding = store.bindPrompt(store.prompt)
  if (binding?.kind !== 'selectN' || !binding.controls) {
    throw new Error('Expected selection')
  }
  let publications = 0
  const unsubscribe = store.subscribe(() => publications++)
  expect(binding.controls.toggle(binding.view.selectNCandidates[0]!)).toBe(true)
  expect(publications).toBe(1)
  expect(viewFor(store, 'selectN').selectNCandidates?.[0]?.selected).toBe(true)
  unsubscribe()
})

test('gather edits publish the committed draft through the bound interface', async () => {
  const { store, source } = await publicationHarness()
  source.sink!.onBatch({
    byteLength: 0,
    messages: [
      {
        type: 36,
        msgId: 1,
        gameStateId: 20,
        payCostsReq: {
          effectCostReq: {
            effectCostType: 5,
            gatherReq: {
              amountToGather: 2,
              sources: [{ sourceId: 7, maxAmount: 2 }],
            },
          },
        },
      },
    ],
  })
  const seen: number[] = []
  const unsubscribe = store.subscribe(() =>
    seen.push(viewFor(store, 'payCosts').gatherCounterCandidates![0]!.amount),
  )
  const bound = store.bindPrompt(store.prompt)
  if (bound?.kind !== 'payCosts' || !bound.controls) {
    throw new Error('Expected payment binding')
  }
  expect(bound.controls.adjust(bound.view.gatherCounterCandidates![0]!, 1)).toBe(true)
  expect(seen).toEqual([1])
  unsubscribe()
})

test('an opening-hand actions request opens its checklist, never priority actions', async () => {
  const { store, source } = await publicationHarness()
  source.sink!.onBatch({
    byteLength: 0,
    messages: [
      {
        type: GREMessageType.ActionsAvailableReq,
        msgId: 7,
        gameStateId: 40,
        prompt: { promptId: 114 },
        actionsAvailableReq: {
          actions: [
            {
              actionType: ActionType.OpeningHandAction,
              instanceId: 101,
              grpId: 201,
              abilityGrpId: 901,
            },
            { actionType: ActionType.Pass },
          ],
        },
      },
    ],
  })
  expect(viewFor(store, 'openingHand').openingHandActions).toMatchObject([
    { index: 0, instanceId: 101, selected: true },
  ])
  expect(store.snapshot().legalActions).toEqual([])
})

const simultaneousTriggers: GREToClientMessage = {
  type: GREMessageType.SelectNreq,
  msgId: 73,
  gameStateId: 42,
  selectNReq: {
    context: SelectionContext.TriggeredAbility,
    optionContext: OptionContext.Stacking,
    idType: IdType.InstanceId,
    ids: [14, 15, 16],
    minSel: 1,
    maxSel: 3,
  },
}

test('live trigger ordering uses the offered response without showing the chooser, once per request', async () => {
  const { store, source } = await publicationHarness()
  const prompts: string[] = []
  const unsubscribe = store.subscribe(() => {
    const prompt = store.snapshot().prompt
    if (prompt) {
      prompts.push(prompt.kind)
    }
  })
  const batch = { byteLength: 0, messages: [simultaneousTriggers] }
  source.sink!.onBatch(batch)
  await Bun.sleep(0)
  expect(source.sent).toHaveLength(1)
  expect(await decodeGre(source.sent[0])).toMatchObject({
    respId: 73,
    gameStateId: 42,
    selectNResp: { ids: [0], useArbitrary: OrderingType.OrderArbitraryOnce },
  })
  expect(prompts).toEqual([])
  source.sink!.onBatch(batch)
  expect(store.prompt).toMatchObject({ kind: 'selectN', waiting: false })
  expect(source.sent).toHaveLength(1)
  unsubscribe()
})

test('manual ordering, Full Control and read-only frames preserve trigger choices', async () => {
  const { store, source } = await publicationHarness()
  const ask = (msgId: number) =>
    source.sink!.onBatch({ byteLength: 0, messages: [{ ...simultaneousTriggers, msgId }] })
  manualTriggerOrder.set(true)
  try {
    ask(31)
    expect(store.prompt).toMatchObject({ kind: 'selectN', waiting: false })
  } finally {
    manualTriggerOrder.set(false)
  }
  store.prioritySettings = { autoPassOption: AutoPassOption.FullControl }
  ask(32)
  expect(store.prompt).toMatchObject({ kind: 'selectN', waiting: false })
  expect(manualTriggerOrder.snapshot()).toBe(false)
  store.prioritySettings = {}
  Object.defineProperty(source, 'canSend', { value: false })
  ask(33)
  expect(store.prompt).toMatchObject({ kind: 'selectN', waiting: false })
  await Bun.sleep(0)
  expect(source.sent).toHaveLength(0)
})

test('failed trigger ordering restores the manual controls and never hides a successor', async () => {
  const { store, source } = await publicationHarness()
  source.failSends = true
  source.sink!.onBatch({ byteLength: 0, messages: [simultaneousTriggers] })
  await Bun.sleep(0)
  expect(store.prompt).toMatchObject({ kind: 'selectN', waiting: false })
  const binding = store.bindPrompt(store.prompt)
  expect(binding?.kind === 'selectN' && !!binding.controls?.automatic).toBe(true)
  source.failSends = false
  source.sink!.onBatch({
    byteLength: 0,
    messages: [
      { ...simultaneousTriggers, msgId: 80 },
      {
        type: GREMessageType.SelectNreq,
        msgId: 81,
        gameStateId: 43,
        selectNReq: { ids: [9, 10], minSel: 1, maxSel: 1 },
      },
    ],
  })
  await Bun.sleep(0)
  expect(store.decisionHorizon?.respId).toBe(81)
  expect(store.prompt).toMatchObject({ kind: 'selectN', waiting: false })
  expect(source.sent).toHaveLength(0)
})

test('an annotation-only update publishes new counters and detaches without mutating the old board', async () => {
  const { store, source } = await publicationHarness()
  const counters = (count: number): AnnotationInfo => ({
    id: 2,
    type: [5, 6, 14],
    affectedIds: [101],
    details: [
      { key: 'counter_type', valueInt32: [1] },
      { key: 'count', valueInt32: [count] },
    ],
  })
  source.sink!.onBatch({
    byteLength: 0,
    messages: [
      fullGameState(1, {
        players: [{ systemSeatNumber: 1 }, { systemSeatNumber: 2 }],
        zones: [{ zoneId: 30, type: ZoneType.Battlefield, objectInstanceIds: [101, 102] }],
        gameObjects: [
          { instanceId: 101, grpId: 101, controllerSeatId: 1 },
          { instanceId: 102, grpId: 102, controllerSeatId: 2 },
        ],
        persistentAnnotations: [
          { id: 1, type: [20], affectorId: 102, affectedIds: [101] },
          counters(3),
        ],
      }),
    ],
  })
  const before = store.snapshot()
  let publications = 0
  const unsubscribe = store.subscribe(() => {
    publications++
  })
  source.sink!.onBatch({
    byteLength: 0,
    messages: [
      diffGameState(2, {
        persistentAnnotations: [counters(4)],
        diffDeletedPersistentAnnotationIds: [1],
      }),
    ],
  })
  unsubscribe()
  const after = store.snapshot()
  expect(publications).toBe(1)
  expect(after).not.toBe(before)
  expect(before.battlefield[0]?.counters?.[0]?.count).toBe(3)
  expect(after.battlefield[0]?.counters?.[0]?.count).toBe(4)
  expect(before.opponentBattlefield[0]?.attachedTo).toEqual({ kind: 'permanent', instanceId: 101 })
  expect(after.opponentBattlefield[0]?.attachedTo).toBeUndefined()
})
