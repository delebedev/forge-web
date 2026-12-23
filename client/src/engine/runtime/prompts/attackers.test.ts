import { viewFor } from '@engine/testing/prompt-test-harness'
import { expect, test } from 'bun:test'
import { bindingFor, encodedPromptHarness, decodeGre } from '../../testing/prompt-test-harness'
import { type GREToClientMessage, type DamageRecipient } from '@engine/generated/gre'
import type { AttackersPromptView } from '@engine/state/gre-prompt-types'
import { attackRefusal, requiredAttackLabel } from './attackers'
import { promptHeading, promptInstruction } from '@engine/state/gre-prompt-view'

test('the attackers heading names the step and only the instruction counts attackers', () => {
  const { owner } = encodedPromptHarness()
  const player: DamageRecipient = { type: 1, playerSystemSeatId: 2 }
  owner.applyFamilyRequest(attackerRequest(50, 60, [player]))
  expect(promptHeading(viewFor(owner, 'attackers'))).toBe('Declare attackers')
  expect(promptInstruction(viewFor(owner, 'attackers'))).toBe(
    '0 attackers selected. Choose attackers, then submit.',
  )
})

test('attacker selection carries its recipient and submits only after the fresh echo', async () => {
  const h = encodedPromptHarness()
  const dispatch = h.owner
  const sent = h.sent
  const player: DamageRecipient = { type: 1, playerSystemSeatId: 2 }
  const planeswalker: DamageRecipient = { type: 2, planeswalkerInstanceId: 200 }
  dispatch.applyFamilyRequest(attackerRequest(50, 60, [player, planeswalker]))

  const candidate = viewFor(dispatch, 'attackers').attackers?.find(
    (attacker) => attacker.damageRecipientKey === '2:0:0:200',
  )
  expect(candidate).toMatchObject({
    attackerInstanceId: 100,
    optionIndex: 0,
    damageRecipientName: 'Planeswalker',
    selected: false,
  })
  await bindingFor(dispatch, 'attackers').controls.choose(candidate!)
  await bindingFor(dispatch, 'attackers').controls.submit()

  expect(sent).toHaveLength(1)
  const delta = await decodeGre(sent[0])
  expect(delta).toMatchObject({
    gameStateId: 60,
    respId: 50,
    declareAttackersResp: {
      selectedAttackers: [
        { attackerInstanceId: 100, alternativeGrpId: 0, selectedDamageRecipient: planeswalker },
      ],
    },
  })
  expect(dispatch.prompt).toMatchObject({ kind: 'attackers', waiting: true, canSubmit: false })

  dispatch.applyFamilyRequest(attackerRequest(51, 61, [player, planeswalker], planeswalker))
  expect(
    viewFor(dispatch, 'attackers').attackers?.find(
      (attacker) => attacker.damageRecipientKey === '2:0:0:200',
    ),
  ).toMatchObject({ selected: true })
  expect(dispatch.prompt).toMatchObject({ kind: 'attackers', waiting: false, canSubmit: true })
  await bindingFor(dispatch, 'attackers').controls.submit()

  expect(sent).toHaveLength(2)
  expect(await decodeGre(sent[1])).toMatchObject({ gameStateId: 61, respId: 51 })
  expect(dispatch.prompt).toMatchObject({ kind: 'attackers', waiting: true, canSubmit: false })
})

test('attacker selection redirects and deselects the exact recipient', async () => {
  const h = encodedPromptHarness()
  const dispatch = h.owner
  const sent = h.sent
  const player: DamageRecipient = { type: 1, playerSystemSeatId: 2 }
  const planeswalker: DamageRecipient = { type: 2, planeswalkerInstanceId: 200 }
  dispatch.applyFamilyRequest(attackerRequest(50, 60, [player, planeswalker], planeswalker))

  await bindingFor(dispatch, 'attackers').controls.choose(
    viewFor(dispatch, 'attackers').attackers!.find(
      (candidate) => candidate.damageRecipientName === 'Opponent',
    )!,
  )
  expect(await decodeGre(sent[0])).toMatchObject({
    declareAttackersResp: { selectedAttackers: [{ selectedDamageRecipient: player }] },
  })

  dispatch.applyFamilyRequest(attackerRequest(51, 61, [player, planeswalker], player))
  await bindingFor(dispatch, 'attackers').controls.choose(
    viewFor(dispatch, 'attackers').attackers!.find((candidate) => candidate.selected)!,
  )
  const deselection = await decodeGre(sent[1])
  expect(deselection.declareAttackersResp).toMatchObject({
    selectedAttackers: [{ attackerInstanceId: 100 }],
  })
  expect(
    deselection.declareAttackersResp!.selectedAttackers![0]!.selectedDamageRecipient,
  ).toBeUndefined()
})

test('attacker submit obeys the server can-submit gate', async () => {
  const h = encodedPromptHarness()
  const dispatch = h.owner
  const sent = h.sent
  const request = attackerRequest(50, 60, [{ type: 1, playerSystemSeatId: 2 }])
  request.declareAttackersReq!.canSubmitAttackers = false
  dispatch.applyFamilyRequest(request)

  await bindingFor(dispatch, 'attackers').controls.submit()
  expect(sent).toEqual([])
})

test('attacker submit stays closed when the encoded request omits a false can-submit gate', async () => {
  const h = encodedPromptHarness()
  const request = attackerRequest(51, 61, [{ type: 1, playerSystemSeatId: 2 }])
  delete request.declareAttackersReq!.canSubmitAttackers
  h.owner.applyFamilyRequest(request)

  const binding = bindingFor(h.owner, 'attackers')
  expect(binding.view.canSubmit).toBe(false)
  await binding.controls.submit()
  expect(h.sent).toEqual([])
})

const seat = (playerSystemSeatId: number): DamageRecipient => ({ type: 1, playerSystemSeatId })

/** Four seats: 100 must attack seat 2, 101 seat 3; 102 is free. All three attack seat 3. */
function encoreRequest(): GREToClientMessage {
  const row = (attackerInstanceId: number, legal: number[]) => ({
    attackerInstanceId,
    legalDamageRecipients: legal.map(seat),
  })
  const everyone = [2, 3, 4]
  return {
    msgId: 50,
    gameStateId: 60,
    type: 26,
    declareAttackersReq: {
      canSubmitAttackers: false,
      hasRequirements: true,
      attackers: [
        { ...row(100, [2]), mustAttack: true, selectedDamageRecipient: seat(3) },
        { ...row(101, [3]), mustAttack: true, selectedDamageRecipient: seat(3) },
        { ...row(102, everyone), selectedDamageRecipient: seat(3) },
      ],
      attackWarnings: [{ instanceId: 100, type: 1, warningPromptId: 124 }],
      qualifiedAttackers: [100, 101, 102].map((id) => row(id, everyone)),
    },
  }
}

test('a creature required to attack one player says whom, and only while it does not', () => {
  const { owner } = encodedPromptHarness()
  owner.applyFamilyRequest(encoreRequest())
  const view = viewFor(owner, 'attackers')
  expect(view.required).toEqual([
    {
      attackerInstanceId: 100,
      name: 'Creature',
      met: false,
      recipients: [{ seatId: 2, name: 'Opponent' }],
    },
    {
      attackerInstanceId: 101,
      name: 'Coral Merfolk',
      met: true,
      recipients: [{ seatId: 3, name: 'Opponent' }],
    },
  ])
  expect(promptInstruction(view)).toBe('Creature must attack Opponent.')
  expect(attackRefusal(view, (id) => ['', '', 'Krenko', 'Talrand'][id])).toBe(
    'Creature must attack Krenko.',
  )
})

test('three tokens of one name each carry the player they must attack', () => {
  const { owner } = encodedPromptHarness()
  const request = encoreRequest()
  const req = request.declareAttackersReq!
  req.attackers = [201, 202, 203].map((attackerInstanceId, index) => ({
    attackerInstanceId,
    legalDamageRecipients: [seat(index + 2)],
    mustAttack: true,
  }))
  req.attackWarnings = [201, 202, 203].map((instanceId) => ({ instanceId, type: 1 }))
  owner.applyFamilyRequest(request)
  const view = viewFor(owner, 'attackers')
  const names = (id: number) => ({ 2: 'Krenko, Mob Boss', 3: 'Talrand', 4: 'Thrasios & Tymna' })[id]
  expect(view.required?.map((attack) => requiredAttackLabel(attack, names))).toEqual([
    'Attack Krenko',
    'Attack Talrand',
    'Attack Thrasios',
  ])
  expect(attackRefusal(view, names)).toBe(
    'Creature must attack Krenko, Mob Boss. Creature must attack Talrand. Creature must attack Thrasios & Tymna.',
  )
})

test('several unmet requirements read as one short list', () => {
  const required = (name: string, ...seats: string[]) => ({
    attackerInstanceId: 1,
    name,
    met: false,
    recipients: seats.map((name) => ({ name })),
  })
  const refusal = (required: AttackersPromptView['required']) =>
    attackRefusal({
      kind: 'attackers',
      interactionKey: 1,
      message: '',
      attackers: [],
      canSubmit: false,
      required,
    })
  expect(
    refusal([
      required('Jubilation', 'Krenko'),
      required('Jubilation', 'Talrand'),
      required('Bears', 'Krenko', 'Talrand'),
    ]),
  ).toBe(
    'Jubilation must attack Krenko. Jubilation must attack Talrand. Bears must attack Krenko or Talrand.',
  )
  expect(
    refusal(['Goblin', 'Goblin', 'Ox', 'Elk', 'Cat', 'Dog'].map((name) => required(name))),
  ).toBe('2 × Goblin must attack. Ox must attack. Elk must attack. 2 more must attack.')
})

test('an attack refused for any other reason still gets a reason', () => {
  const { owner } = encodedPromptHarness()
  const request = attackerRequest(50, 60, [seat(2)], seat(2))
  request.declareAttackersReq!.canSubmitAttackers = false
  owner.applyFamilyRequest(request)
  expect(promptInstruction(viewFor(owner, 'attackers'))).toBe(
    'This attack isn’t legal. Add or remove attackers, or change who they attack.',
  )
})

function attackerRequest(
  msgId: number,
  gameStateId: number,
  recipients: DamageRecipient[],
  selectedDamageRecipient?: DamageRecipient,
): GREToClientMessage {
  return {
    msgId,
    gameStateId,
    type: 26,
    declareAttackersReq: {
      canSubmitAttackers: true,
      attackers: [
        {
          attackerInstanceId: 100,
          alternativeGrpId: 0,
          legalDamageRecipients: recipients,
          ...(selectedDamageRecipient ? { selectedDamageRecipient } : {}),
        },
      ],
    },
  }
}

test('alternative rows preserve exact descriptors and projection payloads cannot replace them', async () => {
  const h = encodedPromptHarness()
  const player: DamageRecipient = { type: 1, playerSystemSeatId: 2 }
  const req = attackerRequest(50, 60, [player])
  const body = req.declareAttackersReq!
  const normal = body.attackers![0]!
  body.attackers = [normal, { ...normal, alternativeGrpId: 162 }]
  h.owner.applyFamilyRequest(req)
  const bound = bindingFor(h.owner, 'attackers')
  const exert = bound.view.attackers[1]!
  await bound.controls.choose({
    ...exert,
    selected: true,
    damageRecipient: { type: 1, playerSystemSeatId: 99 },
  })
  expect(await decodeGre(h.sent[0])).toMatchObject({
    declareAttackersResp: {
      selectedAttackers: [
        { attackerInstanceId: 100, alternativeGrpId: 162, selectedDamageRecipient: player },
      ],
    },
  })
  expect(viewFor(h.owner, 'attackers').attackers?.every((candidate) => !candidate.selected)).toBe(
    true,
  )
})

test('group edits validate every attacker, then clear the echoed draft without committing', async () => {
  const { owner, sent } = encodedPromptHarness()
  const player: DamageRecipient = { type: 1, playerSystemSeatId: 2 }
  const request = (n: number) => {
    const req = attackerRequest(50 + n, 60 + n, [player], n ? player : undefined)
    const rows = req.declareAttackersReq!.attackers!
    rows.push({ ...rows[0], attackerInstanceId: 101 })
    return req
  }
  owner.applyFamilyRequest(request(0))
  const first = bindingFor(owner, 'attackers')
  const choices = first.view.attackers
  expect(await first.controls.choose([choices[0]!, choices[0]!])).toBe(false)
  expect(
    await first.controls.choose([choices[0]!, { ...choices[1]!, attackerInstanceId: 999 }]),
  ).toBe(false)
  expect(sent).toHaveLength(0)
  expect(await first.controls.choose(choices)).toBe(true)
  expect(await decodeGre(sent[0])).toMatchObject({
    declareAttackersResp: {
      selectedAttackers: [100, 101].map((attackerInstanceId) => ({
        attackerInstanceId,
        selectedDamageRecipient: player,
      })),
    },
  })
  owner.applyFamilyRequest(request(1))
  expect(await first.controls.choose(choices)).toBe(false)
  const current = bindingFor(owner, 'attackers')
  expect(await current.controls.choose(current.view.attackers)).toBe(true)
  const cleared = await decodeGre(sent[1])
  expect(cleared).toMatchObject({
    gameStateId: 61,
    respId: 51,
    declareAttackersResp: {
      selectedAttackers: [{ attackerInstanceId: 100 }, { attackerInstanceId: 101 }],
    },
  })
  expect(JSON.stringify(cleared)).not.toContain('selectedDamageRecipient')
  expect(sent).toHaveLength(2)
})

test('attack-all uses the request-correlated shortcut and waits for a new declaration', async () => {
  const h = encodedPromptHarness()
  h.owner.applyFamilyRequest(attackerRequest(50, 60, [{ type: 1, playerSystemSeatId: 2 }]))
  const bound = bindingFor(h.owner, 'attackers')
  expect(await bound.controls.all()).toBe(true)
  expect(await decodeGre(h.sent[0])).toMatchObject({
    gameStateId: 60,
    respId: 50,
    declareAttackersResp: { autoDeclare: true },
  })
  expect(await bound.controls.submit()).toBe(false)
  expect(h.sent).toHaveLength(1)
})
