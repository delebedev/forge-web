import { expect, test } from 'bun:test'
import { GreDispatch } from '../gre-dispatch'
import {
  dispatchHost,
  promptHarness,
  viewFor,
  bindingFor,
  encodedPromptHarness,
  decodeGre,
} from '@engine/testing/prompt-test-harness'
import {
  type ClientToGREMessage,
  type GREToClientMessage,
  type DamageAssignment,
} from '@engine/generated/gre'
test('damage assignment preserves ranges while allowing free creature splits', async () => {
  const sent: ClientToGREMessage[] = []
  const dispatch = new GreDispatch(
    dispatchHost({
      sendGreResponse: (_type, payload) => {
        sent.push(payload)
        return Promise.resolve(true)
      },
    }),
  )
  const request = (
    msgId: number,
    totalDamage: number,
    assignments: DamageAssignment[],
  ): GREToClientMessage => ({
    type: 30,
    msgId,
    gameStateId: 40 + msgId,
    assignDamageReq: { damageAssigners: [{ instanceId: 100, totalDamage, assignments }] },
  })

  dispatch.applyFamilyRequest(
    request(1, 5, [
      { instanceId: 200, minDamage: 2, maxDamage: 5, assignedDamage: 0 },
      { instanceId: 201, minDamage: 2, maxDamage: 5, assignedDamage: 5 },
    ]),
  )
  expect(dispatch.prompt).toMatchObject({ kind: 'assignDamage', canSubmit: true })
  await bindingFor(dispatch, 'assignDamage').controls.submit()

  dispatch.applyFamilyRequest(
    request(2, 5, [
      { instanceId: 200, minDamage: 0, maxDamage: 3, assignedDamage: 4 },
      { instanceId: 201, minDamage: 0, maxDamage: 5, assignedDamage: 1 },
    ]),
  )
  expect(dispatch.prompt).toMatchObject({ kind: 'assignDamage', canSubmit: false })
  await bindingFor(dispatch, 'assignDamage').controls.submit()

  dispatch.applyFamilyRequest(
    request(3, 3, [
      { instanceId: 200, minDamage: 2, maxDamage: 3, assignedDamage: 1 },
      { instanceId: 201, minDamage: 2, maxDamage: 3, assignedDamage: 2 },
    ]),
  )
  expect(dispatch.prompt).toMatchObject({ kind: 'assignDamage', canSubmit: true })
  await bindingFor(dispatch, 'assignDamage').controls.submit()

  dispatch.applyFamilyRequest(
    request(4, 3, [
      { instanceId: 200, minDamage: 2, maxDamage: 3, assignedDamage: 2 },
      { instanceId: 201, minDamage: 2, maxDamage: 3, assignedDamage: 1 },
    ]),
  )
  expect(dispatch.prompt).toMatchObject({ kind: 'assignDamage', canSubmit: true })
  await bindingFor(dispatch, 'assignDamage').controls.submit()

  expect(sent).toEqual([
    {
      gameStateId: 41,
      respId: 1,
      assignDamageResp: {
        assigners: [
          {
            instanceId: 100,
            assignments: [
              { instanceId: 200, assignedDamage: 0 },
              { instanceId: 201, assignedDamage: 5 },
            ],
          },
        ],
      },
    },
    {
      gameStateId: 43,
      respId: 3,
      assignDamageResp: {
        assigners: [
          {
            instanceId: 100,
            assignments: [
              { instanceId: 200, assignedDamage: 1 },
              { instanceId: 201, assignedDamage: 2 },
            ],
          },
        ],
      },
    },
    {
      gameStateId: 44,
      respId: 4,
      assignDamageResp: {
        assigners: [
          {
            instanceId: 100,
            assignments: [
              { instanceId: 200, assignedDamage: 2 },
              { instanceId: 201, assignedDamage: 1 },
            ],
          },
        ],
      },
    },
  ])
})

function damageRequest(msgId = 7): GREToClientMessage {
  return {
    type: 30,
    msgId,
    gameStateId: 23,
    assignDamageReq: {
      damageAssigners: [
        {
          instanceId: 101,
          totalDamage: 5,
          assignments: [
            { instanceId: 102, minDamage: 2, maxDamage: 3, assignedDamage: 2 },
            { instanceId: 2, minDamage: 0, assignedDamage: 3 },
          ],
        },
        {
          instanceId: 103,
          totalDamage: 1,
          assignments: [{ instanceId: 2, maxDamage: 2, assignedDamage: 1 }],
        },
      ],
    },
  }
}

for (const split of [
  [1, 1],
  [0, 2],
  [2, 0],
]) {
  test(`two power can be submitted as creature split ${split}`, async () => {
    const h = encodedPromptHarness()
    h.owner.applyFamilyRequest({
      type: 30,
      msgId: 9,
      gameStateId: 24,
      assignDamageReq: {
        damageAssigners: [
          {
            instanceId: 101,
            totalDamage: 2,
            assignments: split.map((amount, index) => ({
              instanceId: 200 + index,
              minDamage: 2,
              assignedDamage: amount,
            })),
          },
        ],
      },
    })
    expect(h.owner.prompt?.canSubmit).toBe(true)
    expect(await bindingFor(h.owner, 'assignDamage').controls.submit()).toBe(true)
    expect(await decodeGre(h.sent[0])).toMatchObject({
      assignDamageResp: {
        assigners: [
          {
            instanceId: 101,
            assignments: split.map((amount, index) => ({
              instanceId: 200 + index,
              assignedDamage: amount,
            })),
          },
        ],
      },
    })
  })
}

for (const { lethal, split, valid } of [
  { lethal: 2, split: [0, 5, 0], valid: true },
  { lethal: 2, split: [0, 4, 1], valid: false },
  { lethal: 2, split: [2, 2, 1], valid: true },
  { lethal: 1, split: [1, 1, 3], valid: true },
  { lethal: 1, split: [0, 2, 3], valid: false },
  { lethal: 2, split: [2, 2, 0], valid: false },
  { lethal: 2, split: [3, 3, 0], valid: false },
  { lethal: 2, split: [-1, 6, 0], valid: false },
]) {
  test(`trample split ${split} with lethal threshold ${lethal} is ${valid ? 'valid' : 'invalid'}`, async () => {
    const h = encodedPromptHarness()
    h.owner.applyFamilyRequest({
      type: 30,
      msgId: 9,
      gameStateId: 24,
      assignDamageReq: {
        damageAssigners: [
          {
            instanceId: 101,
            totalDamage: 5,
            assignments: [
              { instanceId: 200, minDamage: lethal, assignedDamage: split[0] },
              { instanceId: 201, minDamage: lethal, assignedDamage: split[1] },
              { instanceId: 2, maxDamage: 5 - 2 * lethal, assignedDamage: split[2] },
            ],
          },
        ],
      },
    })
    expect(h.owner.prompt?.canSubmit).toBe(valid)
    expect(await bindingFor(h.owner, 'assignDamage').controls.submit()).toBe(valid)
    expect(h.sent).toHaveLength(valid ? 1 : 0)
  })
}

test('assigning trample to seat four requires lethal damage on each blocker', async () => {
  const h = encodedPromptHarness()
  for (const id of [1, 2, 3, 4]) {
    h.tables.players.set(id, { systemSeatNumber: id })
  }
  const req = damageRequest()
  req.assignDamageReq!.damageAssigners = [
    {
      instanceId: 101,
      totalDamage: 6,
      assignments: [
        { instanceId: 200, minDamage: 2, assignedDamage: 1 },
        { instanceId: 201, minDamage: 2, assignedDamage: 3 },
        { instanceId: 4, maxDamage: 2, assignedDamage: 2 },
      ],
    },
  ]
  h.owner.applyFamilyRequest(req)
  const binding = bindingFor(h.owner, 'assignDamage')
  expect(binding.view.canSubmit).toBe(false)
  expect(await binding.controls.submit()).toBe(false)
  const row = binding.view.damageAssigners[0]!
  binding.controls.adjust(row, row.assignments[0]!, 1)
  binding.controls.adjust(row, row.assignments[1]!, -1)
  expect(await binding.controls.submit()).toBe(true)
  expect(await decodeGre(h.sent[0])).toMatchObject({
    assignDamageResp: {
      assigners: [
        {
          assignments: [
            { instanceId: 200, assignedDamage: 2 },
            { instanceId: 201, assignedDamage: 2 },
            { instanceId: 4, assignedDamage: 2 },
          ],
        },
      ],
    },
  })
})

test('retained damage candidates edit the latest pair draft with authoritative bounds and ordered codec output', async () => {
  const h = encodedPromptHarness()
  h.owner.applyFamilyRequest(damageRequest())
  const b = bindingFor(h.owner, 'assignDamage')
  const assigner = b.view.damageAssigners[0]!
  const blocker = assigner.assignments[0]!
  const defender = assigner.assignments[1]!
  expect(b.controls.adjust(assigner, blocker, -1)).toBe(true)
  expect(h.owner.prompt?.canSubmit).toBe(false)
  expect(await b.controls.submit()).toBe(false)
  expect(b.controls.adjust(assigner, blocker, 1)).toBe(true)
  expect(b.controls.adjust(assigner, { ...blocker, maxDamage: 100, assignedDamage: 0 }, 1)).toBe(
    true,
  )
  expect(
    viewFor(h.owner, 'assignDamage').damageAssigners?.[0]?.assignments[0]?.assignedDamage,
  ).toBe(3)
  expect(b.controls.adjust(assigner, blocker, 1)).toBe(false)
  expect(b.controls.adjust(assigner, defender, -1)).toBe(true)
  expect(viewFor(h.owner, 'assignDamage').damageAssigners?.map((a) => a.assignedTotal)).toEqual([
    5, 1,
  ])
  expect(b.controls.adjust(assigner, { ...defender, instanceId: 999 }, 1)).toBe(false)
  expect(b.controls.adjust({ ...assigner, instanceId: 999 }, defender, 1)).toBe(false)
  expect(b.controls.adjust(assigner, defender, NaN)).toBe(false)
  expect(b.controls.adjust(assigner, defender, 0.5)).toBe(false)
  expect(b.view.damageAssigners[0]?.assignments[0]?.assignedDamage).toBe(2)
  expect(viewFor(h.owner, 'assignDamage').damageAssigners?.[0]?.assignments[1]?.isDefender).toBe(
    true,
  )
  expect(await b.controls.submit()).toBe(true)
  expect(await decodeGre(h.sent[0])).toMatchObject({
    gameStateId: 23,
    respId: 7,
    assignDamageResp: {
      assigners: [
        {
          instanceId: 101,
          assignments: [
            { instanceId: 102, assignedDamage: 3 },
            { instanceId: 2, assignedDamage: 2 },
          ],
        },
        { instanceId: 103, assignments: [{ instanceId: 2, assignedDamage: 1 }] },
      ],
    },
  })
  expect(h.owner.prompt).toBeNull()
})

test('damage totals are independent and a retained candidate cannot edit a successor with repeated ids', async () => {
  const h = encodedPromptHarness()
  h.owner.applyFamilyRequest(damageRequest())
  const old = bindingFor(h.owner, 'assignDamage')
  const first = old.view.damageAssigners[0]!
  const second = old.view.damageAssigners[1]!
  expect(old.controls.adjust(first, first.assignments[1]!, -1)).toBe(true)
  expect(old.controls.adjust(second, second.assignments[0]!, 1)).toBe(true)
  expect(viewFor(h.owner, 'assignDamage').damageAssigners?.map((row) => row.assignedTotal)).toEqual(
    [4, 2],
  )
  expect(h.owner.prompt?.canSubmit).toBe(false)
  expect(await old.controls.submit()).toBe(false)
  h.owner.applyFamilyRequest(damageRequest(8))
  const successor = h.owner.prompt
  const current = bindingFor(h.owner, 'assignDamage')
  expect(current.controls.adjust(first, first.assignments[1]!, -1)).toBe(false)
  expect(current.controls.adjust(current.view.damageAssigners[0]!, first.assignments[1]!, -1)).toBe(
    false,
  )
  expect(old.controls.adjust(first, first.assignments[1]!, -1)).toBe(false)
  expect(await old.controls.submit()).toBe(false)
  expect(h.owner.prompt).toBe(successor)
  expect(h.sent).toEqual([])
})

function blockerChoice(blockers: number[]) {
  const { owner, sent } = promptHarness()
  const assignments = blockers.map((assignedDamage, index) => ({
    instanceId: 102 + index,
    assignedDamage,
    minDamage: 2,
    maxDamage: 7,
  }))
  assignments.push({ instanceId: 2, assignedDamage: 0, minDamage: 0, maxDamage: 7 })
  owner.applyFamilyRequest({
    type: 30,
    msgId: 9,
    gameStateId: 10,
    assignDamageReq: {
      damageAssigners: [{ instanceId: 101, totalDamage: 7, canIgnoreBlockers: true, assignments }],
    },
  })
  return { owner, sent, controls: bindingFor(owner, 'assignDamage').controls }
}

test('a complete damage split still needs an answer to the blocker question', async () => {
  const { owner, controls, sent } = blockerChoice([4, 3])
  expect(owner.prompt).toMatchObject({ asksIgnoreBlockers: true, canSubmit: false })
  expect(await controls.submit()).toBe(false)
  expect(sent).toEqual([])
})

test('ignoring blockers sends all damage to the defender in the last slot', async () => {
  const { controls, sent } = blockerChoice([4, 3])
  expect(await controls.ignoreBlockers()).toBe(true)
  expect(sent).toMatchObject([
    {
      type: 'AssignDamageResp_097b',
      payload: {
        assignDamageResp: {
          assigners: [
            {
              instanceId: 101,
              totalDamage: 7,
              canIgnoreBlockers: true,
              assignments: [
                { instanceId: 102, assignedDamage: 0 },
                { instanceId: 103, assignedDamage: 0 },
                { instanceId: 2, assignedDamage: 7 },
              ],
            },
          ],
        },
      },
    },
  ])
})

test('keeping multiple blockers preserves the proposed split until submission', async () => {
  const { owner, controls, sent } = blockerChoice([4, 3])
  expect(await controls.keepBlockers()).toBe(true)
  expect(sent).toEqual([])
  const divided = bindingFor(owner, 'assignDamage')
  expect(divided.view.asksIgnoreBlockers).toBe(false)
  expect(divided.view.instruction).toContain('7 of 7 damage assigned')
  expect(await divided.controls.ignoreBlockers()).toBe(false)
  expect(await divided.controls.submit()).toBe(true)
  expect(sent[0]?.payload.assignDamageResp?.assigners).toMatchObject([
    {
      instanceId: 101,
      assignments: [
        { instanceId: 102, assignedDamage: 4 },
        { instanceId: 103, assignedDamage: 3 },
        { instanceId: 2, assignedDamage: 0 },
      ],
    },
  ])
})

for (const blockers of [[], [7]]) {
  test(`keeping ${blockers.length} blockers immediately sends zero damage to the defender`, async () => {
    const { controls, sent } = blockerChoice(blockers)
    expect(await controls.keepBlockers()).toBe(true)
    expect(sent[0]?.payload.assignDamageResp?.assigners).toMatchObject([
      {
        instanceId: 101,
        assignments: [
          ...(blockers.length ? [{ instanceId: 102, assignedDamage: 7 }] : []),
          { instanceId: 2, assignedDamage: 0 },
        ],
      },
    ])
  })
}
