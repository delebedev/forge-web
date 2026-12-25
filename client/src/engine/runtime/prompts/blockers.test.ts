import { viewFor } from '@engine/testing/prompt-test-harness'
import { expect, test } from 'bun:test'
import { bindingFor, encodedPromptHarness, decodeGre } from '../../testing/prompt-test-harness'
import { BlockWarningType, type GREToClientMessage } from '@engine/generated/gre'

test('blocker selection waits for its echo before submitting the fresh envelope', async () => {
  const h = encodedPromptHarness()
  const dispatch = h.owner
  const sent = h.sent
  dispatch.applyFamilyRequest(blockerRequest(50, 60))

  const selecting = bindingFor(dispatch, 'blockers').controls.choose(
    viewFor(dispatch, 'blockers').blockers![0]!,
    100,
  )
  await bindingFor(dispatch, 'blockers').controls.submit()
  await selecting

  expect(sent).toHaveLength(1)
  expect(await decodeGre(sent[0])).toMatchObject({
    gameStateId: 60,
    respId: 50,
    declareBlockersResp: {
      selectedBlockers: [{ blockerInstanceId: 101, selectedAttackerInstanceIds: [100] }],
    },
  })
  expect(dispatch.prompt).toMatchObject({ kind: 'blockers', waiting: true, canSubmit: false })

  dispatch.applyFamilyRequest(blockerRequest(51, 61, true))
  expect(dispatch.prompt).toMatchObject({
    kind: 'blockers',
    waiting: false,
    canSubmit: true,
    blockers: [
      { blockerInstanceId: 101, attackers: [{ attackerInstanceId: 100, selected: true }] },
    ],
  })
  await bindingFor(dispatch, 'blockers').controls.submit()

  expect(sent).toHaveLength(2)
  expect(await decodeGre(sent[1])).toMatchObject({ gameStateId: 61, respId: 51 })
  expect(dispatch.prompt).toMatchObject({ kind: 'blockers', waiting: true, canSubmit: false })
})

function blockerRequest(msgId: number, gameStateId: number, selected = false): GREToClientMessage {
  return {
    msgId,
    gameStateId,
    type: 28,
    declareBlockersReq: {
      blockers: [
        {
          blockerInstanceId: 101,
          attackerInstanceIds: [100],
          selectedAttackerInstanceIds: selected ? [100] : [],
        },
      ],
    },
  }
}

test('block assignments redirect, remove, retain other echoed rows and reject unoffered ids', async () => {
  const h = encodedPromptHarness()
  const request = blockerRequest(50, 60, true)
  request.declareBlockersReq!.blockers = [
    { blockerInstanceId: 101, attackerInstanceIds: [102], selectedAttackerInstanceIds: [100] },
    { blockerInstanceId: 103, attackerInstanceIds: [], selectedAttackerInstanceIds: [104] },
  ]
  h.owner.applyFamilyRequest(request)
  const old = bindingFor(h.owner, 'blockers')
  expect(await old.controls.choose(old.view.blockers[0]!, 999)).toBe(false)
  expect(await old.controls.choose(old.view.blockers[0]!, 102)).toBe(true)
  expect(await decodeGre(h.sent[0])).toMatchObject({
    declareBlockersResp: {
      selectedBlockers: [{ blockerInstanceId: 101, selectedAttackerInstanceIds: [102] }],
    },
  })
  expect(
    viewFor(h.owner, 'blockers').blockers?.[0]?.attackers.find((attacker) => attacker.selected)
      ?.attackerInstanceId,
  ).toBe(100)
  const echoed = structuredClone(request)
  echoed.msgId = 51
  echoed.gameStateId = 61
  echoed.declareBlockersReq!.blockers![0]!.selectedAttackerInstanceIds = [102]
  h.owner.applyFamilyRequest(echoed)
  const fresh = bindingFor(h.owner, 'blockers')
  expect(fresh.view.interactionKey).toBe(old.view.interactionKey)
  expect(fresh.view.blockers[1]?.attackers[0]?.selected).toBe(true)
  expect(await old.controls.choose(old.view.blockers[0]!, 100)).toBe(false)
  expect(await fresh.controls.choose(fresh.view.blockers[0]!, 102)).toBe(true)
  const removal = await decodeGre(h.sent[1])
  expect(removal).toMatchObject({
    gameStateId: 61,
    respId: 51,
    declareBlockersResp: { selectedBlockers: [{ blockerInstanceId: 101 }] },
  })
  expect(
    removal.declareBlockersResp!.selectedBlockers![0]!.selectedAttackerInstanceIds ?? [],
  ).toEqual([])
})

test('clearing takes every block back in one answer', async () => {
  const h = encodedPromptHarness()
  const request = blockerRequest(50, 60, true)
  request.declareBlockersReq!.blockers!.push(
    { blockerInstanceId: 103, attackerInstanceIds: [], selectedAttackerInstanceIds: [100, 104] },
    { blockerInstanceId: 105, attackerInstanceIds: [100] },
  )
  h.owner.applyFamilyRequest(request)
  expect(await bindingFor(h.owner, 'blockers').controls.clear()).toBe(true)
  const answer = await decodeGre(h.sent[0])
  const cleared = answer.declareBlockersResp!.selectedBlockers!
  expect(cleared.map((row) => row.blockerInstanceId)).toEqual([101, 103])
  expect(cleared.flatMap((row) => row.selectedAttackerInstanceIds ?? [])).toEqual([])
})

test('insufficient-blockers warnings explain the attacker and block only invalid submission', async () => {
  const h = encodedPromptHarness()
  h.tables.objects.set(100, { instanceId: 100, grpId: 300 })
  h.cardMeta.set(300, { grpId: 300, name: 'Phyrexian Fleshgorger' })
  const warned = blockerRequest(70, 80, true)
  warned.declareBlockersReq!.blockWarnings = [{ instanceId: 100, type: 1, warningPromptId: 117 }]
  h.owner.applyFamilyRequest(warned)
  expect(viewFor(h.owner, 'blockers').instruction).toContain(
    'Phyrexian Fleshgorger needs more blockers',
  )
  expect(viewFor(h.owner, 'blockers').canSubmit).toBe(false)
  expect(await bindingFor(h.owner, 'blockers').controls.submit()).toBe(false)
  expect(h.sent).toHaveLength(0)
  const corrected = blockerRequest(71, 81, true)
  h.owner.applyFamilyRequest(corrected)
  expect(viewFor(h.owner, 'blockers').instruction).not.toContain('needs more blockers')
  expect(viewFor(h.owner, 'blockers').canSubmit).toBe(true)
  await bindingFor(h.owner, 'blockers').controls.submit()
  expect(await decodeGre(h.sent[0])).toMatchObject({ gameStateId: 81, respId: 71 })
  h.owner.applyFamilyRequest(blockerRequest(72, 82))
  expect(viewFor(h.owner, 'blockers').instruction).not.toContain('needs more blockers')
  expect(viewFor(h.owner, 'blockers').canSubmit).toBe(true)
})

test('unpressing one of several blocks keeps the others and counts blockers', async () => {
  const h = encodedPromptHarness()
  const request = blockerRequest(90, 91)
  request.declareBlockersReq!.blockers = [
    {
      blockerInstanceId: 101,
      maxAttackers: 3,
      attackerInstanceIds: [104],
      selectedAttackerInstanceIds: [100, 102],
    },
  ]
  h.owner.applyFamilyRequest(request)
  const bound = bindingFor(h.owner, 'blockers')
  expect(bound.view.instruction).toStartWith('1 blocker assigned.')
  expect(await bound.controls.choose(bound.view.blockers[0]!, 100)).toBe(true)
  expect(await decodeGre(h.sent[0])).toMatchObject({
    declareBlockersResp: {
      selectedBlockers: [{ blockerInstanceId: 101, selectedAttackerInstanceIds: [102] }],
    },
  })
})

/** A lure on 100; 101 and 103 can each block it or 102. */
function lureRequest(blocks: Record<number, number>): GREToClientMessage {
  const request = blockerRequest(50, 60)
  const blockers = [101, 103]
  const free = blockers.filter((id) => blocks[id] !== 100)
  request.declareBlockersReq = {
    hasRequirements: true,
    blockers: blockers.map((blockerInstanceId) => ({
      blockerInstanceId,
      maxAttackers: 1,
      mustBlock: true,
      attackerInstanceIds: blocks[blockerInstanceId] ? [] : [100, 102],
      selectedAttackerInstanceIds: blocks[blockerInstanceId] ? [blocks[blockerInstanceId]!] : [],
    })),
    blockWarnings: free.length
      ? [
          { instanceId: 100, type: BlockWarningType.MustBeBlockedByAll, warningPromptId: 121 },
          ...free.map((instanceId) => ({
            instanceId,
            type: BlockWarningType.MustBlock,
            warningPromptId: 125,
          })),
        ]
      : [],
  }
  return request
}

function named(request: GREToClientMessage) {
  const { owner, tables, cardMeta } = encodedPromptHarness()
  const names = { 100: 'Colossal Dreadmaw', 101: 'Grizzly Bears', 102: 'Craw Wurm', 103: 'Lions' }
  for (const [id, name] of Object.entries(names)) {
    tables.objects.set(Number(id), { instanceId: Number(id), grpId: Number(id) + 200 })
    cardMeta.set(Number(id) + 200, { grpId: Number(id) + 200, name })
  }
  owner.applyFamilyRequest(request)
  const view = viewFor(owner, 'blockers')
  return {
    owner,
    canSubmit: view.canSubmit,
    refusal: view.refusal,
    marks: view.required?.map(({ name, met, label }) => `${name}: ${label}${met ? ', met' : ''}`),
  }
}

test('a lure names every creature that still must block, and whom, until all of them do', async () => {
  const none = named(lureRequest({}))
  expect(none.refusal).toBe('Grizzly Bears and Lions must block Colossal Dreadmaw.')
  expect(none.canSubmit).toBe(false)
  expect(await bindingFor(none.owner, 'blockers').controls.submit()).toBe(false)
  expect(named(lureRequest({ 101: 100 }))).toMatchObject({
    canSubmit: false,
    refusal: 'Lions must block Colossal Dreadmaw.',
    marks: [
      'Lions: Must block',
      'Colossal Dreadmaw: Must be blocked',
      'Grizzly Bears: Must block, met',
    ],
  })
  expect(named(lureRequest({ 101: 102, 103: 100 })).refusal).toBe(
    'Grizzly Bears must block Colossal Dreadmaw.',
  )
  const both = named(lureRequest({ 101: 100, 103: 100 }))
  expect(both.canSubmit).toBe(true)
  expect(both.refusal).toBeUndefined()
})

test('an attacker any one creature may block is named, and its only possible blocker by name', () => {
  const request = lureRequest({})
  request.declareBlockersReq!.blockWarnings = [
    { instanceId: 100, type: BlockWarningType.MustBeBlocked, warningPromptId: 121 },
  ]
  expect(named(request)).toMatchObject({
    canSubmit: false,
    refusal: 'Colossal Dreadmaw must be blocked.',
    marks: ['Colossal Dreadmaw: Must be blocked'],
  })
  request.declareBlockersReq!.blockers![1]!.mustBlock = false
  expect(named(request).refusal).toBe('Grizzly Bears must block Colossal Dreadmaw.')
})

test('a creature that may block any attacker is named without one', () => {
  const request = lureRequest({})
  request.declareBlockersReq!.blockers![1]!.mustBlock = false
  request.declareBlockersReq!.blockWarnings = [
    { instanceId: 101, type: BlockWarningType.MustBlock, warningPromptId: 125 },
  ]
  expect(named(request)).toMatchObject({
    canSubmit: false,
    refusal: 'Grizzly Bears must block.',
    marks: ['Grizzly Bears: Must block'],
  })
})

test('a creature blocking another attacker is not marked as done while one must still be blocked', () => {
  const request = lureRequest({ 101: 102 })
  request.declareBlockersReq!.blockWarnings = [
    { instanceId: 100, type: BlockWarningType.MustBeBlocked, warningPromptId: 121 },
  ]
  expect(named(request)).toMatchObject({
    refusal: 'Colossal Dreadmaw must be blocked.',
    marks: ['Colossal Dreadmaw: Must be blocked'],
  })
})

test('a creature with no room left is not told which of two lures it could block', () => {
  const request = lureRequest({ 101: 102 })
  request.declareBlockersReq!.blockers![0]!.selectedAttackerInstanceIds = [104]
  request.declareBlockersReq!.blockWarnings = [
    { instanceId: 100, type: BlockWarningType.MustBeBlockedByAll, warningPromptId: 121 },
    { instanceId: 102, type: BlockWarningType.MustBeBlockedByAll, warningPromptId: 121 },
    { instanceId: 101, type: BlockWarningType.MustBlock, warningPromptId: 125 },
  ]
  expect(named(request).refusal).toBe(
    'Grizzly Bears must block. Colossal Dreadmaw and Craw Wurm must be blocked.',
  )
})

/** 101 and 103 can each block 100 or 102, with no requirement. */
function restrictedRequest(
  blocks: Record<number, number>,
  type: BlockWarningType | undefined,
  warned: number[],
): GREToClientMessage {
  const request = lureRequest(blocks)
  request.declareBlockersReq!.hasRequirements = false
  request.declareBlockersReq!.hasRestrictions = true
  request.declareBlockersReq!.blockers!.forEach((row) => (row.mustBlock = false))
  request.declareBlockersReq!.blockWarnings = warned.map((instanceId) => ({ instanceId, type }))
  return request
}

test("a creature that can't block alone is named, and holds back the submit until others join it", async () => {
  const type = BlockWarningType.CannotBlockAlone
  const alone = named(restrictedRequest({ 101: 100 }, type, [101]))
  expect(alone).toMatchObject({ canSubmit: false, refusal: "Grizzly Bears can't block alone." })
  expect(await bindingFor(alone.owner, 'blockers').controls.submit()).toBe(false)
  expect(named(restrictedRequest({ 101: 100, 103: 102 }, type, [101, 103]))).toMatchObject({
    canSubmit: false,
    refusal: "Grizzly Bears and Lions can't block with only these creatures.",
  })
  expect(named(restrictedRequest({ 101: 100, 103: 102 }, type, []))).toMatchObject({
    canSubmit: true,
    refusal: undefined,
  })
})

test('a limit on how many creatures block is said while the declaration is over it', () => {
  const blocks = { 101: 100, 103: 102 }
  for (const type of [undefined, BlockWarningType.None]) {
    expect(named(restrictedRequest(blocks, type, [103]))).toMatchObject({
      canSubmit: false,
      refusal: 'No more than 1 creature can block.',
    })
  }
  expect(named(restrictedRequest({ 101: 100 }, undefined, [])).canSubmit).toBe(true)
})
