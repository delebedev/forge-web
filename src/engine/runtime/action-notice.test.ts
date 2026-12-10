import { expect, test } from 'bun:test'
import type { GreFrameSink, GreFrameSource } from './gre-frame-source'
import {
  UNPAYABLE_COST_NOTICE,
  UNPAYABLE_MANA_CHOICE_NOTICE,
  actionNoticeFor,
} from './action-notice'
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
  expect(actionNoticeFor(rejection(UNPAYABLE_COST))).toBe(UNPAYABLE_COST_NOTICE)
  expect(actionNoticeFor(rejection(UNPAYABLE_COST, SELECT_TARGETS_RESP))).toBeNull()
  expect(actionNoticeFor(rejection(REQ_RESP_MISMATCH))).toBeNull()
  expect(actionNoticeFor({ type: ILLEGAL_REQUEST })).toBeNull()
})

test('refused mana choices ask for another answer', () => {
  expect(actionNoticeFor(rejection(UNPAYABLE_COST, CASTING_TIME_OPTIONS_RESP))).toBe(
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
  expect(published).toBe(UNPAYABLE_COST_NOTICE)
  expect(store.snapshot().actionNotice).toBe(UNPAYABLE_COST_NOTICE)
  expect(store.snapshot().errorCount).toBe(0)
  expect(store.rejectionCount).toBe(1)
  unsubscribe()
})

test('an ordinary offer or other rejection shows no notice', async () => {
  const { store, deliver } = await harness()
  expect(store.snapshot().actionNotice).toBeNull()
  deliver(rejection(REQ_RESP_MISMATCH), availableActions(2, 2, offered))
  expect(store.snapshot().actionNotice).toBeNull()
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
  expect(store.snapshot().actionNotice).toBe(UNPAYABLE_COST_NOTICE)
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
