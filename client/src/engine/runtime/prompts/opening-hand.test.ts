import { expect, test } from 'bun:test'
import {
  bindingFor,
  decodeGre,
  encodedPromptHarness,
  viewFor,
} from '@engine/testing/prompt-test-harness'
import { ActionType, GREMessageType, type GREToClientMessage } from '@engine/generated/gre'

const request = (msgId = 7): GREToClientMessage => ({
  type: GREMessageType.ActionsAvailableReq,
  msgId,
  gameStateId: 40,
  prompt: { promptId: 114 },
  actionsAvailableReq: {
    actions: [
      { actionType: ActionType.OpeningHandAction, instanceId: 101, grpId: 201, abilityGrpId: 901 },
      { actionType: ActionType.OpeningHandAction, instanceId: 102, grpId: 202, abilityGrpId: 902 },
      { actionType: ActionType.Pass },
    ],
  },
})

function harness() {
  const h = encodedPromptHarness()
  h.cardMeta.set(201, {
    grpId: 201,
    name: 'Leyline Axe',
    abilities: {
      901: {
        text: 'If Leyline Axe is in your opening hand, you may begin the game with it on the battlefield.',
      },
    },
  })
  h.cardMeta.set(202, {
    grpId: 202,
    name: 'Sphinx of Foresight',
    abilities: { 902: { text: 'You may reveal this card from your opening hand.' } },
  })
  return h
}

test('lists every opening-hand action selected, named by card and ability text', () => {
  const { owner } = harness()
  owner.applyFamilyRequest(request())
  expect(viewFor(owner, 'openingHand')).toMatchObject({
    message: 'Opening hand actions',
    canSubmit: true,
    openingHandActions: [
      {
        index: 0,
        instanceId: 101,
        grpId: 201,
        abilityGrpId: 901,
        name: 'Leyline Axe',
        abilityText: expect.stringContaining('begin the game with it on the battlefield'),
        selected: true,
      },
      { index: 1, name: 'Sphinx of Foresight', selected: true },
    ],
    instruction: expect.stringContaining('2 of 2 selected'),
  })
})

const axe = {
  actionType: ActionType.OpeningHandAction,
  instanceId: 101,
  grpId: 201,
  abilityGrpId: 901,
}
const sphinx = {
  actionType: ActionType.OpeningHandAction,
  instanceId: 102,
  grpId: 202,
  abilityGrpId: 902,
}

/** The server asking again with the actions not yet taken. */
const rerequest = (msgId: number, actions = [sphinx]): GREToClientMessage => ({
  ...request(msgId),
  actionsAvailableReq: { actions: [...actions, { actionType: ActionType.Pass }] },
})

const sentActions = async (sent: Uint8Array[]) =>
  Promise.all(sent.map(async (bytes) => (await decodeGre(bytes)).performActionResp?.actions))

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

test('Done with both selected answers one action, then the next to the request sent again, without a pass', async () => {
  const { owner, sent } = harness()
  owner.applyFamilyRequest(request(7))
  expect(await bindingFor(owner, 'openingHand').controls.submit()).toBe(true)
  expect(await decodeGre(sent[0]!)).toMatchObject({ gameStateId: 40, respId: 7 })
  expect(owner.prompt).toMatchObject({ kind: 'openingHand', waiting: true })
  owner.applyFamilyRequest(rerequest(9))
  await settle()
  expect(owner.prompt).toMatchObject({
    kind: 'openingHand',
    waiting: true,
    openingHandActions: [{ name: 'Leyline Axe' }, { name: 'Sphinx of Foresight' }],
  })
  expect(await sentActions(sent)).toMatchObject([[axe], [sphinx]])
  expect((await decodeGre(sent[1]!)).respId).toBe(9)
  owner.retireFamilyStateWait()
  expect(owner.prompt).toBeNull()
})

test('Done with Sphinx deselected answers Axe, then passes on the request sent again', async () => {
  const { owner, sent } = harness()
  owner.applyFamilyRequest(request(7))
  expect(bindingFor(owner, 'openingHand').controls.toggle(1)).toBe(true)
  expect(viewFor(owner, 'openingHand').openingHandActions.map((a) => a.selected)).toEqual([
    true,
    false,
  ])
  expect(await bindingFor(owner, 'openingHand').controls.submit()).toBe(true)
  owner.applyFamilyRequest(rerequest(9))
  await settle()
  expect(owner.prompt).toMatchObject({
    waiting: true,
    openingHandActions: [{ selected: true }, { selected: false }],
  })
  expect(await sentActions(sent)).toMatchObject([[axe], [{ actionType: ActionType.Pass }]])
  owner.retireFamilyStateWait()
  expect(owner.prompt).toBeNull()
})

test('Done with nothing selected passes once', async () => {
  const { owner, sent } = harness()
  owner.applyFamilyRequest(request())
  bindingFor(owner, 'openingHand').controls.toggle(0)
  bindingFor(owner, 'openingHand').controls.toggle(1)
  expect(await bindingFor(owner, 'openingHand').controls.submit()).toBe(true)
  expect(await sentActions(sent)).toEqual([[{ actionType: ActionType.Pass }]])
  expect(owner.prompt).toBeNull()
})

test('a fresh opening-hand request, not one sent again after Done, is drawn for the player', () => {
  const { owner, sent } = harness()
  owner.applyFamilyRequest(request(7))
  bindingFor(owner, 'openingHand').controls.toggle(1)
  owner.applyFamilyRequest(rerequest(9, [axe, sphinx]))
  expect(sent).toHaveLength(0)
  expect(viewFor(owner, 'openingHand')).toMatchObject({
    waiting: false,
    openingHandActions: [{ selected: true }, { selected: true }],
  })
})

test('an actions request with no opening-hand action is not this family', () => {
  const { owner } = harness()
  owner.applyFamilyRequest({
    ...request(),
    actionsAvailableReq: { actions: [{ actionType: ActionType.Pass }] },
  })
  expect(owner.prompt).toBeNull()
})
