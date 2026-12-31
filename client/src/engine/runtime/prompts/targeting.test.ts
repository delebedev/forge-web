import { expect, test } from 'bun:test'
import { GreDispatch } from '../gre-dispatch'
import {
  dispatchHost,
  bindingFor,
  encodedPromptHarness,
  decodeGre,
  viewFor,
} from '../../testing/prompt-test-harness'
import {
  type ClientToGREMessage,
  type GREToClientMessage,
  type SelectAction,
} from '@engine/generated/gre'
import type { GreTables } from '@engine/state/gre-tables'
import { submitsNoTargets, targetCountText } from './targeting'

test('abortable target prompts cancel without a response id and wait for server state', async () => {
  let accepted = true
  const sent: { type: string; payload: ClientToGREMessage }[] = []
  const dispatch = new GreDispatch(
    dispatchHost({
      sendGreResponse: (type, payload) => {
        sent.push({ type, payload })
        return Promise.resolve(accepted)
      },
    }),
  )
  const cancellable = targetRequest(40, 58, 7, 1, 0)
  cancellable['allowCancel'] = 2
  cancellable['allowUndo'] = true
  dispatch.applyFamilyRequest({ ...cancellable, type: 34 })

  expect(dispatch.prompt).toMatchObject({ kind: 'targets', canCancel: true, waiting: false })
  await bindingFor(dispatch, 'targets').controls.cancel()
  expect(sent).toEqual([{ type: 'CancelActionReq_097b', payload: { gameStateId: 58 } }])
  expect(dispatch.prompt).toMatchObject({
    kind: 'targets',
    canCancel: true,
    waiting: true,
    message: 'Cancelling action…',
  })

  dispatch.retireCancelledAction()
  expect(dispatch.prompt).toBeNull()

  const anotherCancellable = targetRequest(41, 59, 8, 1, 0)
  anotherCancellable['allowCancel'] = 2
  dispatch.applyFamilyRequest({ ...anotherCancellable, type: 34 })
  expect(dispatch.prompt).toMatchObject({ kind: 'targets', canCancel: true })

  accepted = false
  await bindingFor(dispatch, 'targets').controls.cancel()
  expect(dispatch.prompt).toMatchObject({
    kind: 'targets',
    canCancel: true,
    waiting: false,
    message: 'Select target (1)',
  })
})

test('mandatory target prompts cannot cancel', async () => {
  const sent: ClientToGREMessage[] = []
  const dispatch = new GreDispatch(
    dispatchHost({
      sendGreResponse: (_type, payload) => {
        sent.push(payload)
        return Promise.resolve(true)
      },
    }),
  )
  const mandatory = targetRequest(40, 58, 7, 1, 0)
  mandatory['allowCancel'] = 3
  mandatory['allowUndo'] = false
  dispatch.applyFamilyRequest({ ...mandatory, type: 34 })

  expect(dispatch.prompt).toMatchObject({ kind: 'targets', canCancel: false })
  await bindingFor(dispatch, 'targets').controls.cancel()
  expect(sent).toEqual([])
})

test('target presentation preserves the request source and each selection range', () => {
  const tables: GreTables = {
    objects: new Map([
      [100, { instanceId: 100, type: 1, grpId: 42 }],
      [106, { instanceId: 106, type: 3, grpId: 700, parentId: 100 }],
    ]),
    zones: new Map(),
    players: new Map(),
  }
  const dispatch = new GreDispatch(
    dispatchHost({
      tables: () => tables,
      cardMeta: () => new Map([[42, { grpId: 42, name: 'Goblin Cratermaker' }]]),
    }),
  )
  dispatch.applyFamilyRequest({
    type: 34,
    msgId: 11,
    gameStateId: 4,
    selectTargetsReq: {
      sourceId: 106,
      targets: [
        { targetIdx: 1, minTargets: 1, maxTargets: 1, selectedTargets: 0, targets: [] },
        { targetIdx: 2, minTargets: 0, maxTargets: 2, selectedTargets: 1, targets: [] },
      ],
    },
  })
  expect(dispatch.prompt?.source).toEqual({ instanceId: 106, name: 'Goblin Cratermaker' })
  expect(viewFor(dispatch, 'targets').targetGroups).toEqual([
    { index: 1, min: 1, max: 1, selected: 0 },
    { index: 2, min: 0, max: 2, selected: 1 },
  ])
  dispatch.reset()
  expect(dispatch.prompt).toBeNull()
})

function targetRequest(
  msgId: number,
  gameStateId: number,
  targetIdx: number,
  legalAction: SelectAction,
  selectedTargets: number,
): GREToClientMessage {
  return {
    msgId,
    gameStateId,
    selectTargetsReq: {
      targets: [
        {
          targetIdx,
          minTargets: 1,
          maxTargets: 1,
          selectedTargets,
          targets: [{ targetInstanceId: 2, legalAction }],
        },
      ],
    },
  }
}

test('group-scoped selection and deselection preserve the exact offered descriptor', async () => {
  const h = encodedPromptHarness()
  const request: GREToClientMessage = {
    type: 34,
    msgId: 40,
    gameStateId: 58,
    selectTargetsReq: {
      sourceId: 106,
      abilityGrpId: 700,
      targets: [
        {
          targetIdx: 1,
          minTargets: 0,
          maxTargets: 2,
          selectedTargets: 1,
          targets: [{ targetInstanceId: 101, legalAction: 2 }],
        },
        {
          targetIdx: 2,
          minTargets: 0,
          maxTargets: 1,
          selectedTargets: 0,
          targets: [{ targetInstanceId: 101, legalAction: 1 }],
        },
      ],
    },
  }
  h.owner.applyFamilyRequest(request)
  const bound = bindingFor(h.owner, 'targets')
  // Candidate presentation cannot override the authoritative deselection action.
  expect(await bound.controls.choose({ ...bound.view.candidates[0]!, selected: false })).toBe(true)
  expect(await bound.controls.choose(bound.view.candidates[1]!)).toBe(false)
  expect(h.sent).toHaveLength(1)
  expect(await decodeGre(h.sent[0])).toMatchObject({
    gameStateId: 58,
    respId: 40,
    selectTargetsResp: {
      target: {
        targetIdx: 1,
        minTargets: 0,
        maxTargets: 2,
        selectedTargets: 0,
        targets: [{ targetInstanceId: 101, legalAction: 2 }],
      },
    },
  })
})

test('target controls reject unoffered groups and actions without sending', async () => {
  const h = encodedPromptHarness()
  h.owner.applyFamilyRequest({ ...targetRequest(40, 58, 7, 1, 0), type: 34 })
  const bound = bindingFor(h.owner, 'targets')
  const candidate = bound.view.candidates[0]!
  expect(await bound.controls.choose({ ...candidate, targetIdx: 8 })).toBe(false)
  expect(await bound.controls.choose({ ...candidate, legalAction: 2 })).toBe(false)
  expect(await bound.controls.submit()).toBe(false)
  expect(h.sent).toEqual([])
})

test('single-target selection waits for the echo and submits its fresh envelope', async () => {
  let currentGameStateId = 999
  const h = encodedPromptHarness({
    gameStateId: () => currentGameStateId,
  })
  const dispatch = h.owner
  const sent = h.sent
  dispatch.applyFamilyRequest({ ...targetRequest(40, 58, 7, 1, 0), type: 34 })
  const interactionKey = dispatch.prompt?.interactionKey

  const candidate = viewFor(dispatch, 'targets').candidates?.[0]
  expect(candidate).toMatchObject({
    targetIdx: 7,
    targetInstanceId: 2,
    legalAction: 1,
    selected: false,
  })
  await bindingFor(dispatch, 'targets').controls.choose(candidate!)

  const delta = await decodeGre(sent[0])
  expect(delta).toMatchObject({
    gameStateId: 58,
    respId: 40,
    selectTargetsResp: {
      target: {
        targetIdx: 7,
        selectedTargets: 1,
        targets: [{ targetInstanceId: 2, legalAction: 1 }],
      },
    },
  })
  expect(dispatch.prompt).toMatchObject({ kind: 'targets', waiting: true })
  expect(dispatch.prompt?.interactionKey).toBe(interactionKey)

  currentGameStateId = 1000
  const echo = targetRequest(41, 59, 7, 2, 1)
  dispatch.applyFamilyRequest({ ...echo, type: 34 })
  await Bun.sleep(0)

  expect(await decodeGre(sent[1])).toMatchObject({ gameStateId: 59, respId: 41 })
  expect(dispatch.prompt).toMatchObject({ kind: 'targets', waiting: true })
  expect(dispatch.prompt?.interactionKey).toBe(interactionKey)
})

test('a full pair of required targets remains editable until confirmed', async () => {
  const { owner, sent } = encodedPromptHarness()
  const request = (n: number) => {
    const req = targetRequest(40 + n, 58 + n, 7, 1, n)
    const group = req.selectTargetsReq!.targets![0]!
    group.minTargets = group.maxTargets = 2
    group.targets = [2, 3].map((targetInstanceId, i) => ({
      targetInstanceId,
      legalAction: i < n ? 2 : 1,
    }))
    return { ...req, type: 34 as const }
  }
  owner.applyFamilyRequest(request(1))
  const before = bindingFor(owner, 'targets')
  await before.controls.choose(before.view.candidates[1]!)
  owner.applyFamilyRequest(request(2))
  await Bun.sleep(0)
  expect(sent).toHaveLength(1)
  expect(await before.controls.submit()).toBe(false)
  expect(await bindingFor(owner, 'targets').controls.submit()).toBe(true)
  expect(await decodeGre(sent[1])).toMatchObject({ gameStateId: 60, respId: 42 })
})

test('optional targets wait for explicit submit against the echoed envelope', async () => {
  const h = encodedPromptHarness({})
  const dispatch = h.owner
  const sent = h.sent
  const initial = targetRequest(40, 58, 7, 1, 0)
  const initialGroup = initial.selectTargetsReq!.targets![0]!
  initialGroup.minTargets = 0
  initialGroup.maxTargets = 2
  dispatch.applyFamilyRequest({ ...initial, type: 34 })

  const selecting = bindingFor(dispatch, 'targets').controls.choose(
    viewFor(dispatch, 'targets').candidates![0],
  )
  expect(dispatch.prompt).toMatchObject({ waiting: true, canSubmit: false })
  await selecting
  const echo = targetRequest(41, 59, 7, 1, 1)
  const echoGroup = echo.selectTargetsReq!.targets![0]!
  echoGroup.minTargets = 0
  echoGroup.maxTargets = 2
  dispatch.applyFamilyRequest({ ...echo, type: 34 })

  expect(sent).toHaveLength(1)
  expect(dispatch.prompt).toMatchObject({ waiting: false, canSubmit: true })
  await bindingFor(dispatch, 'targets').controls.submit()
  expect(await decodeGre(sent[1])).toMatchObject({ gameStateId: 59, respId: 41 })
  expect(dispatch.prompt).toMatchObject({ waiting: true, canSubmit: false })
  expect(sent).toHaveLength(2)
})

test('an any-number target prompt carries its ability text, the count and an empty submit', () => {
  const text =
    'At the beginning of each end step, if you gained life this turn, distribute up to that many +1/+1 counters among any number of other target creatures.'
  const tables: GreTables = {
    objects: new Map([
      [100, { instanceId: 100, type: 1, grpId: 42 }],
      [106, { instanceId: 106, type: 3, grpId: 700, parentId: 100 }],
      [7, { instanceId: 7, type: 1, grpId: 43 }],
    ]),
    zones: new Map(),
    players: new Map(),
  }
  const dispatch = new GreDispatch(
    dispatchHost({
      tables: () => tables,
      cardMeta: () =>
        new Map([
          [42, { grpId: 42, name: 'Lathiel, the Bounteous Dawn', abilities: { 700: { text } } }],
          [43, { grpId: 43, name: 'Grizzly Bears' }],
        ]),
    }),
  )
  const request = (selectedTargets: number): GREToClientMessage => ({
    type: 34,
    msgId: 11 + selectedTargets,
    gameStateId: 4 + selectedTargets,
    selectTargetsReq: {
      sourceId: 106,
      targets: [
        {
          targetIdx: 1,
          minTargets: 0,
          maxTargets: 4,
          selectedTargets,
          targets: [{ targetInstanceId: 7, legalAction: selectedTargets ? 2 : 1 }],
        },
      ],
    },
  })
  dispatch.applyFamilyRequest(request(0))
  const empty = viewFor(dispatch, 'targets')
  expect(empty.abilityText).toBe(text)
  expect(empty.distributes).toBe('+1/+1 counters')
  expect(targetCountText(empty.targetGroups!)).toBe('0 of up to 4 targets chosen')
  expect(submitsNoTargets(empty)).toBe(true)
  dispatch.applyFamilyRequest(request(1))
  const one = viewFor(dispatch, 'targets')
  expect(targetCountText(one.targetGroups!)).toBe('1 of up to 4 targets chosen')
  expect(submitsNoTargets(one)).toBe(false)
})

test('targeting shows one named effect, while ambiguous groups retain their IDs and distribution', () => {
  const distribute = 'Deal 3 damage divided as you choose among any number of targets.'
  const exile = 'Exile target creature.'
  const tables: GreTables = {
    objects: new Map([[100, { instanceId: 100, type: 1, grpId: 42 }]]),
    zones: new Map(),
    players: new Map(),
  }
  const dispatch = new GreDispatch(
    dispatchHost({
      tables: () => tables,
      cardMeta: () =>
        new Map([
          [
            42,
            {
              grpId: 42,
              abilities: {
                700: { text: 'Choose two —', modalChildGrpIds: [701, 702] },
                701: { text: distribute },
                702: { text: exile },
              },
            },
          ],
        ]),
    }),
  )
  const view = (msgId: number, abilityGrpId: number, ...ids: number[]) => {
    dispatch.applyFamilyRequest({
      type: 34,
      msgId,
      gameStateId: msgId,
      selectTargetsReq: {
        sourceId: 100,
        abilityGrpId,
        targets: ids.map((targetingAbilityGrpId, index) => ({
          targetIdx: index + 1,
          targetingAbilityGrpId,
        })),
      },
    })
    return viewFor(dispatch, 'targets')
  }

  expect(view(1, 700, 700).activeEffect).toBeUndefined()
  expect(view(2, 700, 702)).toMatchObject({
    activeEffect: exile,
    targetingAbilityGrpIds: [700, 702],
  })
  const ambiguous = view(3, 701, 701, 702)
  expect(ambiguous.activeEffect).toBeUndefined()
  expect(ambiguous.abilityText).toBe(distribute)
  expect(ambiguous.targetingAbilityGrpIds).toEqual([701, 702])
  expect(ambiguous.distributes).toBe('damage')
})

test('an Aura target clause does not replace the spell’s effect', () => {
  const tables: GreTables = {
    objects: new Map([[100, { instanceId: 100, type: 1, grpId: 42 }]]),
    zones: new Map(),
    players: new Map(),
  }
  const dispatch = new GreDispatch(
    dispatchHost({
      tables: () => tables,
      cardMeta: () =>
        new Map([
          [
            42,
            {
              grpId: 42,
              rulesText: 'Enchant creature\nEnchanted creature gets +1/+0 and has flying.',
              abilities: { 700: { text: 'Enchant creature' } },
            },
          ],
        ]),
    }),
  )
  dispatch.applyFamilyRequest({
    type: 34,
    msgId: 1,
    gameStateId: 1,
    selectTargetsReq: {
      sourceId: 100,
      abilityGrpId: 42,
      targets: [{ targetIdx: 1, targetingAbilityGrpId: 700 }],
    },
  })
  const view = viewFor(dispatch, 'targets')
  expect(view.abilityText).toBe('Enchant creature')
  expect(view.activeEffect).toBeUndefined()
})

test('target counts name fixed and ranged groups', () => {
  expect(
    targetCountText([
      { index: 1, min: 1, max: 1, selected: 0 },
      { index: 2, min: 1, max: 3, selected: 2 },
    ]),
  ).toBe('0 of 1 target chosen · 2 of 1–3 targets chosen')
})
