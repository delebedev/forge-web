import { followedChoice } from './followed-choice'
import type { PromptView } from '@engine/state/gre-prompt-types'
import { ActionType, SelectAction, ManaColor, type ClientToGREMessage } from '@engine/generated/gre'
import { isRecord } from '@engine/state/gre-records'
import type { LegalAction } from '@engine/state/gre-view-types'

export function canSuggest(action: LegalAction) {
  return (
    (action.actionType === ActionType.Cast || action.actionType === ActionType.Play) &&
    !action.alternativeGrpId &&
    !action.hasAlternativeCost &&
    !!action.cardName
  )
}

/** A suggestion is a pointer to one of the viewer's current offers. Never render worker text. */
function forgeChoice(proposal: Record<string, unknown>, offers: LegalAction[]) {
  if (proposal['alternativeGrpId'] != null) {
    return
  }
  const card = proposal['card']
  if (!isRecord(card) || (card['kind'] != null && card['kind'] !== 'card')) {
    return
  }
  const type =
    proposal['intent'] === 'cast'
      ? ActionType.Cast
      : proposal['intent'] === 'play_land'
        ? ActionType.Play
        : undefined
  const matches = offers.filter(
    (a) =>
      canSuggest(a) &&
      a.actionType === type &&
      a.instanceId === card['instanceId'] &&
      (card['grpId'] == null || a.grpId === card['grpId']) &&
      a.abilityGrpId === (proposal['abilityGrpId'] ?? 0),
  )
  return matches.length === 1 ? matches[0] : undefined
}

export type GuidePoint = { id: number; player?: boolean; stack?: boolean }
export type GuideStep = {
  title: string
  modes?: { cto: number; groups: number[] }
  detail?: string
  from?: GuidePoint
  to?: GuidePoint
}

function forgeStep(raw: Record<string, unknown>, prompt: PromptView): GuideStep | undefined {
  const intent = raw['intent']
  const ids = raw['responseIds']
  const id =
    Array.isArray(ids) && ids.length === 1 && typeof ids[0] === 'number' ? ids[0] : undefined
  if (prompt.kind === 'attackers') {
    const count = prompt.attackers.filter((a) => a.selected).length
    if (intent === 'submit_attackers' && count && prompt.canSubmit) {
      return {
        title: 'Confirm this attack',
        detail: count === 1 ? 'One attacker selected' : count + ' attackers selected',
      }
    }
    if (intent !== 'attack' || !id) {
      return
    }
    const recipients = raw['attackRecipients']
    const receiver =
      Array.isArray(recipients) && recipients.find((r) => isRecord(r) && r['attackerId'] === id)
    if (Array.isArray(recipients) && recipients.length > 0 && !receiver) {
      return
    }
    const choices = prompt.attackers.filter(
      (a) =>
        a.attackerInstanceId === id &&
        !a.selected &&
        (!receiver ||
          receiver.recipientId ===
            (a.damageRecipient.playerSystemSeatId || a.damageRecipient.planeswalkerInstanceId)),
    )
    if (choices.length !== 1) {
      return
    }
    const a = choices[0]!
    const seatId = a.damageRecipient.playerSystemSeatId
    const target = seatId || a.damageRecipient.planeswalkerInstanceId
    if (!target) {
      return
    }
    return {
      title: (count ? 'Also attack with ' : 'Attack with ') + a.name,
      detail: a.damageRecipientName === 'Opponent' ? undefined : 'Attack ' + a.damageRecipientName,
      from: { id },
      to: { id: target, player: !!seatId },
    }
  }
  if (prompt.kind === 'blockers') {
    const assigned = prompt.blockers.some((b) => b.attackers.some((a) => a.selected))
    if (intent === 'submit_blockers' && assigned && prompt.canSubmit && !prompt.refusal) {
      return { title: 'Confirm these blocks' }
    }
    const blocks = raw['blocks']
    if (intent !== 'block' || !Array.isArray(blocks) || blocks.length !== 1) {
      return
    }
    const pair = blocks[0]
    const b = prompt.blockers.find((b) => b.blockerInstanceId === pair?.blocker?.instanceId)
    const a = b?.attackers.find(
      (a) => a.attackerInstanceId === pair?.attacker?.instanceId && !a.selected,
    )
    if (!a || !b) {
      return
    }
    return {
      title: 'Block ' + a.name + ' with ' + b.blockerName,
      from: { id: b.blockerInstanceId },
      to: { id: a.attackerInstanceId },
    }
  }
  if (prompt.kind === 'targets') {
    if (
      intent === 'submit_targets' &&
      prompt.canSubmit &&
      prompt.candidates.some((c) => c.selected)
    ) {
      return { title: 'Confirm targets', detail: prompt.source?.name }
    }
    const groups = raw['targetGroups']
    if (intent !== 'target' || !id || !isRecord(groups)) {
      return
    }
    const matches = prompt.candidates.filter((c) => {
      const group = groups[String(c.targetIdx)]
      return (
        c.targetInstanceId === id &&
        !c.selected &&
        c.legalAction === SelectAction.Select &&
        Array.isArray(group) &&
        group.includes(id)
      )
    })
    if (matches.length !== 1) {
      return
    }
    const c = matches[0]!
    return {
      title: 'Target ' + c.name,
      detail: prompt.source?.name,
      from: prompt.source && { id: prompt.source.instanceId, stack: true },
      to: { id, player: c.isPlayer },
    }
  }
  return undefined
}

type CombatGuide = { title: string; picks: GuideStep[]; matched: number; differs: boolean }

/** Read the whole declaration once. Subsequent echoes only change which pairs remain. */
function combatGuide(raw: Record<string, unknown>, prompt: PromptView): CombatGuide | undefined {
  if (!isRecord(raw['combatPlan'])) {
    return
  }
  const plan = raw['combatPlan']
  const attack = prompt.kind === 'attackers'
  if (!attack && prompt.kind !== 'blockers') {
    return
  }
  if (
    !(attack ? ['attack', 'submit_attackers'] : ['block', 'submit_blockers']).includes(
      String(raw['intent']),
    )
  ) {
    return
  }
  const pairs = attack
    ? prompt.attackers.map((a) => ({
        id: a.attackerInstanceId,
        target: a.damageRecipient.playerSystemSeatId || a.damageRecipient.planeswalkerInstanceId,
        player: !!a.damageRecipient.playerSystemSeatId,
        selected: a.selected,
        title: a.name + (a.damageRecipientName === 'Opponent' ? '' : ' → ' + a.damageRecipientName),
      }))
    : prompt.blockers.flatMap((b) =>
        b.attackers.map((a) => ({
          id: b.blockerInstanceId,
          target: a.attackerInstanceId,
          player: false,
          selected: a.selected,
          title: b.blockerName + ' → ' + a.name,
        })),
      )
  const picks: GuideStep[] = []
  let matched = 0
  for (const [source, dest] of Object.entries(plan)) {
    const options = pairs.filter(
      (p) =>
        String(p.id) === source && (dest === p.target || (dest === null && attack && p.player)),
    )
    const pair = options[0]
    if (options.length !== 1 || !pair?.target) {
      return
    }
    if (pair.selected) {
      matched++
    } else {
      picks.push({
        title: pair.title,
        from: { id: pair.id },
        to: { id: pair.target, player: pair.player },
      })
    }
  }
  const differs = pairs.filter((p) => p.selected).length !== matched
  const ready = prompt.canSubmit && (attack || !prompt.refusal)
  const title = differs
    ? attack
      ? 'Forge’s attack'
      : 'Forge’s blocks'
    : picks.length
      ? attack
        ? 'Attack with'
        : 'Block with'
      : !matched
        ? attack
          ? 'No attacks'
          : 'No blocks'
        : !ready
          ? 'Check the declaration'
          : attack
            ? 'Confirm this attack'
            : 'Confirm these blocks'
  return { title, picks, matched, differs }
}

function castingGuide(raw: Record<string, unknown>, prompt: PromptView): GuideStep | undefined {
  const intent = raw['intent']
  const ids = raw['responseIds']
  const cto = raw['ctoId']
  if (prompt.kind === 'castingOptions') {
    const options = prompt.castingOptions
    const option = options.find((o) => o.ctoId === cto)
    if (intent === 'modal' && option) {
      const groups = raw['modalGrpIds']
      if (!Array.isArray(groups) || !groups.length) {
        return
      }
      const modes = groups.map((id) =>
        option.modalOptions.find((m) => m.grpId === id && m.available),
      )
      if (
        modes.some((m) => !m) ||
        option.modalOptions.some((m) => m.selected && !groups.includes(m.grpId))
      ) {
        return
      }
      const names = modes.map((m) => m!.label || m!.rulesText)
      if (names.every(Boolean)) {
        return {
          title: names.join(' · '),
          modes: { cto: option.ctoId, groups: modes.map((m) => m!.grpId) },
        }
      }
    }
    if (intent === 'optional_cost' && cto === 0 && options.some((o) => o.ctoId !== 0)) {
      return { title: 'Skip the extra cost' }
    }
    if (intent === 'optional_cost' && option?.label) {
      return { title: option.label }
    }
    if (intent === 'alternate_cost' && option && Array.isArray(ids) && ids.length === 1) {
      const branch = option.selectNOptions.find((o) => o.id === ids[0])
      if (branch?.label) {
        return { title: branch.label }
      }
    }
    if (intent === 'mana_type') {
      const choices = raw['manaTypes']
      if (!Array.isArray(choices) || !choices.length || choices.length !== options.length) {
        return
      }
      const labels = options.map((o) => {
        const pick = choices.find((c) => c?.ctoId === o.ctoId)
        return Object.entries(ManaColor).find(
          ([name, value]) => name === pick?.color?.split('_')[0] && o.manaColors.includes(value),
        )?.[0]
      })
      if (labels.every(Boolean)) {
        return { title: 'Choose ' + labels.join(', ') }
      }
    }
  }
  if (intent === 'numeric' && prompt.kind === 'numericInput') {
    const n = raw['numericValue']
    if (
      typeof n === 'number' &&
      Number.isInteger(n) &&
      n >= prompt.numericMin &&
      n <= prompt.numericMax &&
      (n - prompt.numericMin) % (prompt.numericStep || 1) === 0
    ) {
      return { title: (prompt.numericAmount ? 'Choose ' : 'Set X to ') + n }
    }
  }
  if (
    prompt.kind === 'selectN' &&
    (prompt.payingCost ? intent === 'pay_cost' : intent === 'select_n') &&
    Array.isArray(ids) &&
    ids.length
  ) {
    const cards = ids.map((id) => prompt.selectNCandidates.find((c) => c.instanceId === id))
    if (
      cards.some((c) => !c || c.staticChoice) ||
      prompt.selectNCandidates.some((c) => c.selected && !ids.includes(c.instanceId))
    ) {
      return
    }
    const pending = cards.filter((c) => !c!.selected)
    return pending.length
      ? {
          title:
            (prompt.payingCost ? 'Pay with ' : 'Choose ') + pending.map((c) => c!.name).join(', '),
          from: { id: pending[0]!.instanceId },
        }
      : prompt.canSubmit
        ? { title: prompt.payingCost ? 'Confirm payment' : 'Confirm your choice' }
        : undefined
  }
  if (prompt.kind === 'payCosts') {
    if (intent === 'cancel' && prompt.optional) {
      return { title: prompt.optional.declineLabel }
    }
    if (prompt.canSubmit && ((intent === 'auto_tap' && cto === 0) || intent === 'pass')) {
      return {
        title: prompt.optional
          ? 'Pay the cost'
          : prompt.attackCost
            ? 'Pay for the attack'
            : 'Finish paying',
      }
    }
    if (intent === 'perform' && Array.isArray(ids) && ids.length === 1) {
      const offered = prompt.payCostCandidates?.filter(
        (c) =>
          c.actionType === ActionType.MakePayment &&
          c.instanceId === ids[0] &&
          c.abilityGrpId === (raw['abilityGrpId'] ?? 0),
      )
      if (offered?.length === 1) {
        const payment = offered[0]!
        return { title: 'Pay with ' + payment.name, from: { id: payment.instanceId } }
      }
    }
    if (intent === 'pay_cost' && Array.isArray(ids) && ids.length) {
      const candidates = ids.map((id) => prompt.payCostCandidates?.find((c) => c.instanceId === id))
      if (candidates.every(Boolean)) {
        return {
          title: 'Pay with ' + candidates.map((c) => c!.name).join(', '),
          from: { id: candidates[0]!.instanceId },
        }
      }
    }
  }
  return
}

/** Rebind every answer to what this seat can see and choose right now. */
export function bindAdvice(
  raw: unknown,
  key: string,
  seat: number,
  context: PromptView | LegalAction[],
) {
  if (!isRecord(raw) || raw['seat'] !== seat || raw['promptKey'] !== key || raw['reason'] != null) {
    return
  }
  const follows = (input: ClientToGREMessage) =>
    input.systemSeatId === seat &&
    [input.gameStateId, input.respId].join(':') === key &&
    followedChoice(raw, input)
  const fallback = raw['decisionSource'] === 'Default'
  if (Array.isArray(context)) {
    if (raw['intent'] === 'pass') {
      return { kind: 'pass' as const }
    }
    const move = forgeChoice(raw, context)
    if (move) {
      const cast = move.actionType === ActionType.Cast
      return {
        kind: 'card' as const,
        move,
        cast,
        fallback,
        follows: cast ? follows : undefined,
      }
    }
    return
  }
  if (context.waiting) {
    return
  }
  // Earlier workers report a simultaneous block declaration in the next response itself.
  const blocks = raw['blocks']
  if (
    context.kind === 'blockers' &&
    raw['intent'] === 'block' &&
    raw['combatPlan'] == null &&
    Array.isArray(blocks) &&
    blocks.length > 1
  ) {
    const pairs: Record<number, number> = {}
    for (const pair of blocks) {
      const from = pair?.blocker?.instanceId
      const to = pair?.attacker?.instanceId
      if (!Number.isInteger(from) || !Number.isInteger(to) || from in pairs) {
        return
      }
      pairs[from] = to
    }
    const plan = combatGuide({ ...raw, combatPlan: pairs }, context)
    if (plan) {
      return { kind: 'combat' as const, plan, fallback }
    }
    return
  }
  if ((context.kind === 'attackers' || context.kind === 'blockers') && raw['combatPlan'] != null) {
    const plan = combatGuide(raw, context)
    if (plan) {
      return { kind: 'combat' as const, plan, fallback }
    }
    return
  }
  const step = castingGuide(raw, context) ?? forgeStep(raw, context)
  if (step) {
    return { kind: 'step' as const, step, fallback, follows }
  }
  return
}
