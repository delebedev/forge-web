import { expect, test } from 'bun:test'
import { ActionType, ClientMessageType, SelectAction } from '@engine/generated/gre'
import { deriveLegalActions } from '@engine/state/gre-legal-actions'
import { EMPTY_GAME_STATE } from '@engine/state/gre-accumulator'
import { bindAdvice } from './forge-choice'
import { afterReply, followedChoice } from './followed-choice'

const forgeChoice = (...args: Parameters<typeof bindAdvice>) => bindAdvice(...args)?.move
const forgeStep = (...args: Parameters<typeof bindAdvice>) => bindAdvice(...args)?.step
const combatGuide = (...args: Parameters<typeof bindAdvice>) => bindAdvice(...args)?.plan

const card = { instanceId: 14, grpId: 42 }
const proposal = { seat: 1, promptKey: '12:8', intent: 'cast', card }
const offers = deriveLegalActions(
  [
    { ...card, actionType: ActionType.Cast },
    { ...card, instanceId: 17, actionType: ActionType.Cast },
  ],
  EMPTY_GAME_STATE.tables,
  new Map([[42, { grpId: 42, name: 'Shock' }]]),
)

test('uses the offered land and excludes alternate costs', () => {
  const land = { ...offers[0]!, actionType: ActionType.Play, cardName: 'Plains' }
  const play = { ...proposal, intent: 'play_land' }
  expect(forgeChoice(play, '12:8', 1, [land])).toBe(land)
  expect(
    forgeChoice(proposal, '12:8', 1, [{ ...offers[0]!, hasAlternativeCost: true }]),
  ).toBeUndefined()
})

test('points to the offered copy, never a name from the consultation', () => {
  expect(forgeChoice({ ...proposal, card: { ...card, name: 'Other' } }, '12:8', 1, offers)).toBe(
    offers[0],
  )
  expect(forgeChoice(proposal, '12:9', 1, offers)).toBeUndefined()
  expect(forgeChoice(proposal, '12:8', 2, offers)).toBeUndefined()
  expect(forgeChoice(proposal, '12:8', 1, offers.slice(1))).toBeUndefined()
  expect(forgeChoice(proposal, '12:8', 1, offers.concat(offers))).toBeUndefined()
})

test('a fallback, another mode or a different card cannot become a cast suggestion', () => {
  for (const change of [
    { intent: 'pass' },
    { reason: 'default' },
    { alternativeGrpId: 23 },
    { card: { ...card, grpId: 87 } },
    { intent: 'play_land' },
    { abilityGrpId: 12 },
    { card: null },
  ]) {
    expect(forgeChoice({ ...proposal, ...change }, '12:8', 1, offers)).toBeUndefined()
  }
})

const promptBase = { interactionKey: 8, message: '', canSubmit: true }
const request = { seat: 1, promptKey: '12:8' }

test('attack suggestions match the defender and advance to confirmation', () => {
  const attacker = {
    attackerInstanceId: 434,
    optionIndex: 0,
    damageRecipient: { playerSystemSeatId: 2 },
    damageRecipientKey: '2:0:2:0',
    damageRecipientName: 'Opponent',
    name: 'Valkyrie',
    grpId: 2,
    selected: false,
  }
  const prompt = { ...promptBase, kind: 'attackers' as const, attackers: [attacker] }
  const attack = {
    ...request,
    intent: 'attack',
    responseIds: [434],
    attackRecipients: [{ attackerId: 434, recipientId: 2 }],
  }
  const submit = { ...request, intent: 'submit_attackers' }
  expect(forgeStep(attack, '12:8', 1, prompt)?.to).toEqual({ id: 2, player: true })
  expect(
    forgeStep(
      { ...attack, attackRecipients: [{ attackerId: 434, recipientId: 3 }] },
      '12:8',
      1,
      prompt,
    ),
  ).toBeUndefined()
  expect(forgeStep(submit, '12:8', 1, prompt)).toBeUndefined()
  attacker.selected = true
  expect(forgeStep(attack, '12:8', 1, prompt)).toBeUndefined()
  expect(forgeStep(submit, '12:8', 1, prompt)?.title).toBe('Confirm this attack')
})

test('a block must be an offered pairing for this blocker', () => {
  const prompt = {
    ...promptBase,
    kind: 'blockers' as const,
    blockers: [
      {
        blockerInstanceId: 314,
        blockerName: 'Giada',
        blockerGrpId: 7,
        attackers: [{ attackerInstanceId: 429, name: 'Goblin Token', grpId: 8, selected: false }],
      },
    ],
  }
  const block = (instanceId: number) => ({
    ...request,
    intent: 'block',
    blocks: [{ blocker: { instanceId: 314 }, attacker: { instanceId } }],
  })
  expect(forgeStep(block(429), '12:8', 1, prompt)).toMatchObject({
    from: { id: 314 },
    to: { id: 429 },
  })
  expect(forgeStep(block(430), '12:8', 1, prompt)).toBeUndefined()
})

test('a target must still be selectable in the requested group', () => {
  const candidate = {
    targetInstanceId: 454,
    targetIdx: 1,
    legalAction: SelectAction.Select,
    name: 'Krenko',
    grpId: 33,
    selected: false,
  }
  const prompt = {
    ...promptBase,
    kind: 'targets' as const,
    source: { instanceId: 546, name: 'Get Lost' },
    candidates: [candidate],
  }
  const target = { ...request, intent: 'target', responseIds: [454], targetGroups: { 1: [454] } }
  expect(forgeStep(target, '12:8', 1, prompt)).toMatchObject({
    from: { id: 546, stack: true },
    to: { id: 454 },
  })
  expect(forgeStep(target, '12:9', 1, prompt)).toBeUndefined()
  expect(forgeStep({ ...target, targetGroups: { 2: [454] } }, '12:8', 1, prompt)).toBeUndefined()
  const pick = (targetIdx: number) => ({
    type: ClientMessageType.SelectTargetsResp,
    selectTargetsResp: { target: { targetIdx, targets: [candidate] } },
  })
  const submit = { ...request, intent: 'submit_targets' }
  const bound = bindAdvice(target, '12:8', 1, prompt)
  const sent = { ...pick(1), gameStateId: 12, respId: 8, systemSeatId: 1 }
  expect(bound?.follows?.(sent)).toBe(true)
  expect(bound?.follows?.({ ...sent, respId: 9 })).toBe(false)
  expect(bound?.follows?.({ ...sent, systemSeatId: 2 })).toBe(false)
  expect(followedChoice(target, pick(2))).toBe(false)
  expect(followedChoice(submit, pick(1))).toBe(false)
  expect(followedChoice(submit, { type: ClientMessageType.SubmitTargetsReq })).toBe(true)
  const picked = afterReply(
    { kind: 'targets', key: '12:8', scope: 'match', turn: 1 },
    sent,
    !!bound?.follows?.(sent),
  )
  expect(afterReply(picked, { type: ClientMessageType.SubmitTargetsReq }, false)).toMatchObject({
    kind: 'targets',
    advance: true,
  })
  expect(afterReply(picked, pick(2), false)).toBeUndefined()
  candidate.selected = true
  expect(forgeStep(target, '12:8', 1, prompt)).toBeUndefined()
})

test('the complete attack is stable across picks in either order and rejects a superset', () => {
  const attackers = [1, 2, 3].map((id) => ({
    attackerInstanceId: id,
    optionIndex: 0,
    damageRecipient: { playerSystemSeatId: 4 },
    damageRecipientKey: '4',
    damageRecipientName: 'Opponent',
    name: 'Creature ' + id,
    grpId: id,
    selected: false,
  }))
  const prompt = { ...promptBase, kind: 'attackers' as const, attackers }
  const raw = { ...request, intent: 'attack', responseIds: [1], combatPlan: { 1: 4, 2: 4 } }
  const read = () => combatGuide(raw, '12:8', 1, prompt)
  expect(read()?.picks.map((p) => p.from?.id)).toEqual([1, 2])
  attackers[1]!.selected = true
  expect(read()?.picks.map((p) => p.from?.id)).toEqual([1])
  attackers[0]!.selected = true
  expect(read()?.title).toBe('Confirm this attack')
  attackers[2]!.selected = true
  expect(read()?.differs).toBe(true)
  expect(read()?.title).not.toContain('Confirm')
  expect(combatGuide({ ...raw, combatPlan: { 1: 7 } }, '12:8', 1, prompt)).toBeUndefined()
  expect(combatGuide(raw, '12:9', 1, prompt)).toBeUndefined()
})

test('a paired block plan, an explicit empty plan and no plan are distinct', () => {
  const blockers = [4, 5].map((id) => ({
    blockerInstanceId: id,
    blockerName: 'Soldier',
    blockerGrpId: 9,
    attackers: [{ attackerInstanceId: 7, name: 'Dragon', grpId: 10, selected: false }],
  }))
  const prompt = { ...promptBase, kind: 'blockers' as const, blockers }
  const raw = { ...request, intent: 'block' }
  const read = (combatPlan: unknown) => combatGuide({ ...raw, combatPlan }, '12:8', 1, prompt)
  const blocks = [4, 5].map((instanceId) => ({
    blocker: { instanceId },
    attacker: { instanceId: 7 },
  }))
  const legacy = (values: typeof blocks) =>
    combatGuide({ ...raw, blocks: values }, '12:8', 1, prompt)
  expect(legacy(blocks)?.picks).toHaveLength(2)
  expect(legacy([blocks[0]!, blocks[0]!])).toBeUndefined()
  blockers[1]!.attackers[0]!.selected = true
  expect(legacy(blocks)?.matched).toBe(1)
  blockers[1]!.attackers[0]!.selected = false
  expect(read({ 4: 7, 5: 7 })?.picks).toHaveLength(2)
  expect(read({ 4: 7, 5: 6 })).toBeUndefined()
  expect(read({})?.title).toBe('No blocks')
  expect(read(null)).toBeUndefined()
  expect(bindAdvice({ ...raw, combatPlan: { 999: 2 } }, '12:8', 1, prompt)).toBeUndefined()
})

test('a cast follows the offered instance through its actual modes', () => {
  const cast = (instanceId: number) => ({
    performActionResp: { actions: [{ actionType: ActionType.Cast, instanceId }] },
  })
  const move = bindAdvice(proposal, '12:8', 1, offers)
  const next = (instanceId: number) => {
    const input = { ...cast(instanceId), systemSeatId: 1, gameStateId: 12, respId: 8 }
    return afterReply(
      { kind: 'actions', key: '12:8', scope: 'match', turn: 1 },
      input,
      !!move?.follows?.(input),
    )
  }
  expect(next(14)).toMatchObject({ kind: 'actions', advance: true })
  expect(next(17)).toBeUndefined()
  expect(
    followedChoice(proposal, {
      performActionResp: {
        actions: [{ actionType: ActionType.Cast, instanceId: 14, alternativeGrpId: 8 }],
      },
    }),
  ).toBe(false)
  expect(followedChoice(proposal, cast(17))).toBe(false)
  const option = {
    interactionKey: 8,
    ctoId: 3,
    optionType: 10 as const,
    grpId: 1,
    abilityGrpId: 1,
    minSelect: 1,
    maxSelect: 1,
    selectionPayable: true,
    label: 'Choose',
    manaColors: [],
    selectedManaColor: null,
    selectNOptions: [],
    modalOptions: [
      {
        index: 0,
        grpId: 5,
        label: 'Draw a card',
        additionalCost: null,
        available: true,
        selectable: true,
        selected: false,
      },
    ],
  }
  const prompt = { ...promptBase, kind: 'castingOptions' as const, castingOptions: [option] }
  const mode = { ...request, intent: 'modal', ctoId: 3, modalGrpIds: [5] }
  expect(forgeStep(mode, '12:8', 1, prompt)?.title).toBe('Draw a card')
  expect(forgeStep({ ...mode, ctoId: 2 }, '12:8', 1, prompt)).toBeUndefined()
  const choose = (id: number) => ({
    castingTimeOptionsResp: {
      castingTimeOptionResp: { ctoId: 3, chooseModalResp: { grpIds: [id] } },
    },
  })
  expect(followedChoice(mode, choose(5))).toBe(true)
  expect(followedChoice(mode, choose(6))).toBe(false)
})

test('additional costs use the offered cards and stop on a different payment', () => {
  const raw = { ...request, intent: 'pay_cost', responseIds: [7] }
  const candidate = {
    interactionKey: 8,
    instanceId: 7,
    grpId: 1,
    name: 'Mountain',
    selected: false,
    zoneType: 2,
    staticChoice: false,
  }
  const prompt = {
    ...promptBase,
    kind: 'selectN' as const,
    payingCost: true,
    selectNCandidates: [candidate],
  }
  expect(forgeStep(raw, '12:8', 1, prompt)?.title).toBe('Pay with Mountain')
  expect(forgeStep(raw, '12:8', 1, { ...prompt, payingCost: false })).toBeUndefined()
  candidate.selected = true
  expect(forgeStep(raw, '12:8', 1, prompt)?.title).toBe('Confirm payment')
  expect(followedChoice(raw, { effectCostResp: { costSelection: { ids: [8] } } })).toBe(false)
})

test('a permanent payment matches the exact offered ability', () => {
  const pay = { ...request, intent: 'perform', abilityGrpId: 35, responseIds: [44] }
  const action = { actionType: ActionType.MakePayment, instanceId: 44, abilityGrpId: 35 }
  const prompt = {
    ...promptBase,
    kind: 'payCosts' as const,
    payCostCandidates: [
      { ...action, name: 'Soldier', grpId: 3, interactionKey: 8, actionIndex: 0 },
    ],
  }
  expect(forgeStep(pay, '12:8', 1, prompt)?.from?.id).toBe(44)
  expect(forgeStep({ ...pay, abilityGrpId: 36 }, '12:8', 1, prompt)).toBeUndefined()
  expect(followedChoice(pay, { performActionResp: { actions: [action] } })).toBe(true)
})

test('a discard can be a plain card selection and still match one of several copies', () => {
  const raw = { ...request, intent: 'select_n', responseIds: [101] }
  const prompt = {
    ...promptBase,
    kind: 'selectN' as const,
    selectNCandidates: [100, 101].map((instanceId) => ({
      interactionKey: 8,
      instanceId,
      grpId: 1,
      name: 'Mountain',
      selected: false,
      zoneType: 2,
      staticChoice: false,
    })),
  }
  expect(forgeStep(raw, '12:8', 1, prompt)?.from?.id).toBe(101)
  expect(followedChoice(raw, { selectNResp: { ids: [100] } })).toBe(false)
  expect(followedChoice(raw, { selectNResp: { ids: [101] } })).toBe(true)
})
