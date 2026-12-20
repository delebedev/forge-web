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

test('Done takes the selected actions and passes on the rest in one response', async () => {
  const { owner, sent } = harness()
  owner.applyFamilyRequest(request())
  expect(bindingFor(owner, 'openingHand').controls.toggle(1)).toBe(true)
  expect(viewFor(owner, 'openingHand').openingHandActions.map((a) => a.selected)).toEqual([
    true,
    false,
  ])
  expect(await bindingFor(owner, 'openingHand').controls.submit()).toBe(true)
  expect(await decodeGre(sent[0]!)).toMatchObject({
    gameStateId: 40,
    respId: 7,
    performActionResp: {
      actions: [
        { actionType: ActionType.OpeningHandAction, instanceId: 101, abilityGrpId: 901 },
        { actionType: ActionType.Pass },
      ],
    },
  })
  expect(owner.prompt).toBeNull()
})

test('Done with nothing selected passes', async () => {
  const { owner, sent } = harness()
  owner.applyFamilyRequest(request())
  bindingFor(owner, 'openingHand').controls.toggle(0)
  bindingFor(owner, 'openingHand').controls.toggle(1)
  expect(await bindingFor(owner, 'openingHand').controls.submit()).toBe(true)
  const decoded = await decodeGre(sent[0]!)
  expect(decoded.performActionResp?.actions).toEqual([{ actionType: ActionType.Pass }])
})

test('an actions request with no opening-hand action is not this family', () => {
  const { owner } = harness()
  owner.applyFamilyRequest({
    ...request(),
    actionsAvailableReq: { actions: [{ actionType: ActionType.Pass }] },
  })
  expect(owner.prompt).toBeNull()
})
