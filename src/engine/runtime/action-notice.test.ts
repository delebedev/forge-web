import { expect, test } from 'bun:test'
import type { GreFrameSink, GreFrameSource } from './gre-frame-source'
import {
  UNPAYABLE_MANA_CHOICE_NOTICE,
  actionNoticeFor,
  chooseAgainNotice,
  noManaNotice,
  unpayableCostNotice,
} from './action-notice'
import type { CardMeta } from '@engine/state/gre-view-types'
import { availableActions, fullGameState } from '../testing/gre-test-frames'
import type {
  Action,
  ClientMessageType,
  FailureReason,
  GREToClientMessage,
} from '@engine/generated/gre'

const ILLEGAL_REQUEST = 12
const UNPAYABLE_COST = 18 as const
const REQ_RESP_MISMATCH = 3 as const
const ACTION_CAST = 1
const ACTION_PASS = 5
const ACTION_MANA = 4
const PERFORM_ACTION_RESP = 15 as const
const SELECT_TARGETS_RESP = 30 as const
const CASTING_TIME_OPTIONS_RESP = 46 as const

class FakeSource implements GreFrameSource {
  sink: GreFrameSink | null = null
  isOpen = true
  readonly canSend = true
  sent: Uint8Array[] = []
  start(sink: GreFrameSink): void {
    this.sink = sink
  }
  stop(): void {
    this.isOpen = false
  }
  send(bytes: Uint8Array): void {
    this.sent.push(bytes)
  }
}

function rejection(
  reason: FailureReason,
  invalidType: ClientMessageType = PERFORM_ACTION_RESP,
): GREToClientMessage {
  return {
    type: ILLEGAL_REQUEST,
    msgId: 9,
    gameStateId: 2,
    illegalRequestMessage: {
      invalidMessage: { type: invalidType, systemSeatId: 1, gameStateId: 1, respId: 1 },
      reason,
    },
  }
}

function turn(gameStateId: number, turnNumber: number) {
  return {
    ...fullGameState(gameStateId, {}),
    gameStateMessage: {
      ...fullGameState(gameStateId, {}).gameStateMessage,
      turnInfo: { turnNumber, activeSeatId: 1, priorityPlayer: 1, decisionPlayer: 1 },
    },
  }
}

const TAP_NOTICE = unpayableCostNotice('it')

const offered: Action[] = [
  { actionType: ACTION_CAST, instanceId: 100, grpId: 900 },
  { actionType: ACTION_MANA, instanceId: 200, abilityGrpId: 1001 },
  { actionType: ACTION_PASS },
]

async function harness() {
  Object.defineProperty(globalThis, 'location', {
    configurable: true,
    value: new URL('http://localhost'),
  })
  const { GreStore } = await import('./gre-store')
  const store = new GreStore()
  const source = new FakeSource()
  store.attachSource(source)
  const deliver = (...messages: unknown[]) =>
    source.sink!.onBatch({ byteLength: 0, messages: messages as never })
  deliver(turn(1, 3), availableActions(1, 1, offered))
  return { store, source, deliver }
}

test('only an unpaid cost of a chosen action explains a rejection to the player', () => {
  expect(actionNoticeFor(rejection(UNPAYABLE_COST), offered)).toEqual({
    text: TAP_NOTICE,
    tapFor: 'it',
  })
  expect(actionNoticeFor(rejection(UNPAYABLE_COST, SELECT_TARGETS_RESP))).toBeNull()
  expect(actionNoticeFor(rejection(REQ_RESP_MISMATCH))).toBeNull()
  expect(actionNoticeFor({ type: ILLEGAL_REQUEST })).toBeNull()
})

test('the notice names the refused card and asks for taps only when a source is offered', () => {
  const refused = rejection(UNPAYABLE_COST)
  refused.illegalRequestMessage!.invalidMessage!.performActionResp = { actions: [offered[0]!] }
  const names = new Map([[900, { name: 'Shock' }]])
  expect(actionNoticeFor(refused, offered, names)?.text).toBe(
    'Tap the highlighted cards for mana, then choose Shock again.',
  )
  const withoutMana = offered.filter((action) => action.actionType !== ACTION_MANA)
  expect(actionNoticeFor(refused, withoutMana, names)).toEqual({
    text: "You can't pay for Shock right now.",
  })
})

test('refused mana choices ask for another answer', () => {
  expect(actionNoticeFor(rejection(UNPAYABLE_COST, CASTING_TIME_OPTIONS_RESP))?.text).toBe(
    UNPAYABLE_MANA_CHOICE_NOTICE,
  )
  expect(actionNoticeFor(rejection(REQ_RESP_MISMATCH, CASTING_TIME_OPTIONS_RESP))).toBeNull()
})

test('refused mana choices show the notice instead of counting an error', async () => {
  const { store, deliver } = await harness()
  deliver(rejection(UNPAYABLE_COST, CASTING_TIME_OPTIONS_RESP))
  expect(store.snapshot().actionNotice).toBe(UNPAYABLE_MANA_CHOICE_NOTICE)
  expect(store.snapshot().errorCount).toBe(0)
  expect(store.rejectionCount).toBe(1)
})

test('the notice stays over the re-asked mana choices until they are answered', async () => {
  const { store, source, deliver } = await harness()
  const manaChoices = (msgId: number, gameStateId: number) => ({
    type: 46,
    msgId,
    gameStateId,
    castingTimeOptionsReq: {
      castingTimeOptionReq: [
        { ctoId: 1, castingTimeOptionType: 9, selectManaTypeReq: { manaColors: [3, 6] } },
        { ctoId: 2, castingTimeOptionType: 9, selectManaTypeReq: { manaColors: [3, 6] } },
      ],
    },
  })
  const answerBlack = async () => {
    const bound = store.bindPrompt(store.prompt)
    if (bound?.kind !== 'castingOptions' || !bound.controls) {
      throw new Error('Expected casting controls')
    }
    for (const option of bound.view.castingOptions) {
      bound.controls.selectManaType(option, 3)
    }
    expect(await bound.controls.submitManaTypes()).toBe(true)
  }
  deliver(manaChoices(5, 2))
  await answerBlack()
  deliver(rejection(UNPAYABLE_COST, CASTING_TIME_OPTIONS_RESP), manaChoices(6, 2))
  expect(store.snapshot().prompt?.kind).toBe('castingOptions')
  expect(store.snapshot().actionNotice).toBe(UNPAYABLE_MANA_CHOICE_NOTICE)
  await answerBlack()
  expect(source.sent.length).toBe(2)
  expect(store.snapshot().actionNotice).toBeNull()
})

test('a rolled-back cast publishes the notice and keeps it over the same offer', async () => {
  const { store, deliver } = await harness()
  let published: string | null | undefined
  const unsubscribe = store.subscribe(() => {
    published = store.snapshot().actionNotice
  })
  deliver(rejection(UNPAYABLE_COST), availableActions(2, 2, offered))
  expect(published).toBe(TAP_NOTICE)
  expect(store.snapshot().actionNotice).toBe(TAP_NOTICE)
  expect(store.snapshot().manaSourceHints).toEqual([200])
  expect(store.snapshot().errorCount).toBe(0)
  expect(store.rejectionCount).toBe(1)
  unsubscribe()
})

test('a refusal with no mana source offered says so and marks nothing', async () => {
  const { store, deliver } = await harness()
  const withoutMana = offered.filter((action) => action.actionType !== ACTION_MANA)
  deliver(availableActions(2, 2, withoutMana))
  deliver(rejection(UNPAYABLE_COST), availableActions(3, 3, withoutMana))
  expect(store.snapshot().actionNotice).toBe(noManaNotice('it'))
  expect(store.snapshot().manaSourceHints).toEqual([])
})

test('an ordinary offer or other rejection shows no notice', async () => {
  const { store, deliver } = await harness()
  expect(store.snapshot().actionNotice).toBeNull()
  deliver(rejection(REQ_RESP_MISMATCH), availableActions(2, 2, offered))
  expect(store.snapshot().actionNotice).toBeNull()
  expect(store.snapshot().manaSourceHints).toEqual([])
  expect(store.snapshot().errorCount).toBe(1)
  expect(store.rejectionCount).toBe(1)
})

test('the next submitted action clears the notice', async () => {
  const { store, source, deliver } = await harness()
  deliver(rejection(UNPAYABLE_COST), availableActions(2, 2, offered))
  await store.passPriority()
  expect(source.sent.length).toBe(1)
  expect(store.snapshot().actionNotice).toBeNull()
})

test('tapping a mana source keeps the notice', async () => {
  const { store, source, deliver } = await harness()
  deliver(rejection(UNPAYABLE_COST), availableActions(2, 2, offered))
  const mana = store.legalActions.find((action) => action.actionType === ACTION_MANA)!
  await store.performLegalAction(mana)
  expect(source.sent.length).toBe(1)
  expect(store.snapshot().actionNotice).toBe(TAP_NOTICE)
})

test('a sent prompt response clears the notice', async () => {
  const { store, source, deliver } = await harness()
  deliver(rejection(UNPAYABLE_COST), availableActions(2, 2, offered))
  const respond = (
    store as unknown as {
      sendGreResponse: (type: string, payload: object, generation: number) => Promise<boolean>
    }
  ).sendGreResponse.bind(store)
  expect(await respond('SubmitTargetsReq', { gameStateId: 2 }, store.sessionGeneration)).toBe(true)
  expect(source.sent.length).toBe(1)
  expect(store.snapshot().actionNotice).toBeNull()
})

test('a new turn retires the notice', async () => {
  const { store, deliver } = await harness()
  deliver(rejection(UNPAYABLE_COST), availableActions(2, 2, offered))
  deliver(turn(3, 4))
  expect(store.snapshot().actionNotice).toBeNull()
})

test('tapped sources lose their mark and choosing the spell again clears the notice', async () => {
  const { store, source, deliver } = await harness()
  deliver(rejection(UNPAYABLE_COST), availableActions(2, 2, offered))
  const mana = store.legalActions.find((action) => action.actionType === ACTION_MANA)!
  await store.performLegalAction(mana)
  const withoutMana = offered.filter((action) => action.actionType !== ACTION_MANA)
  deliver(availableActions(3, 3, withoutMana))
  expect(store.snapshot().actionNotice).toBe(chooseAgainNotice('it'))
  expect(store.snapshot().manaSourceHints).toEqual([])
  const cast = store.legalActions.find((action) => action.actionType === ACTION_CAST)!
  await store.performLegalAction(cast)
  expect(source.sent.length).toBe(2)
  expect(store.snapshot().actionNotice).toBeNull()
})

test('a cast refused for payment names the card and marks the offered sources', async () => {
  const { store, source, deliver } = await harness()
  ;(store as unknown as { cardMeta: Map<number, CardMeta> }).cardMeta.set(900, {
    name: 'Shock',
  } as CardMeta)
  const cast = store.legalActions.find((action) => action.actionType === ACTION_CAST)!
  await store.performLegalAction(cast)
  expect(source.sent.length).toBe(1)
  expect(store.legalActions).toEqual([])
  const refused = rejection(UNPAYABLE_COST)
  refused.illegalRequestMessage!.invalidMessage!.performActionResp = { actions: [offered[0]!] }
  deliver(refused, availableActions(2, 2, offered))
  expect(store.snapshot().actionNotice).toBe(unpayableCostNotice('Shock'))
  expect(store.snapshot().manaSourceHints).toEqual([200])
  expect(store.legalActions.map((action) => action.actionType)).toContain(ACTION_CAST)
})
