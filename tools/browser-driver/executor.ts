import type { Locator, Page } from '@playwright/test'
import type {
  BrowserGreState,
  CopilotProposal,
  DecisionHorizon,
  FailureClassification,
  VisibleInteraction,
} from './types.ts'

const ACTION_TYPES: Readonly<Record<string, number>> = {
  cast: 1,
  cast_mdfc: 1,
  activate: 2,
  play_land: 3,
  cast_adventure: 16,
  cast_omen: 24,
}
const VISIBLE_INTERACTION_TIMEOUT_MS = 2_000
/** Every read has a limit: the board can take a control away at any point before the press. */
const READ = { timeout: VISIBLE_INTERACTION_TIMEOUT_MS }

export class DriverFailure extends Error {
  readonly classification: FailureClassification
  readonly details: Record<string, unknown>

  constructor(
    classification: FailureClassification,
    message: string,
    details: Record<string, unknown> = {},
  ) {
    super(message)
    this.name = 'DriverFailure'
    this.classification = classification
    this.details = details
  }
}

export async function readGreState(page: Page): Promise<BrowserGreState | null> {
  return page.evaluate(() => {
    const read = (window as unknown as { __greState?: () => BrowserGreState | null }).__greState
    const state = typeof read === 'function' ? read() : null
    if (!state) {
      return null
    }
    return {
      matchId: state.matchId,
      horizon: state.horizon,
      presentationLagging: state.presentationLagging,
      positionKey: state.positionKey,
      prompt: state.prompt ? { kind: state.prompt.kind } : null,
      gameOver: state.gameOver,
      outcome: state.outcome,
      status: state.status,
      connected: state.connected,
      turn: state.turn,
      phase: state.phase,
      step: state.step,
      gsId: state.gsId,
    }
  })
}

function sameHorizon(left: DecisionHorizon | null, right: DecisionHorizon): boolean {
  return (
    left != null &&
    left.kind === right.kind &&
    left.promptKey === right.promptKey &&
    left.gameStateId === right.gameStateId &&
    left.respId === right.respId
  )
}

async function requireHorizon(
  page: Page,
  matchId: string,
  expected: DecisionHorizon,
): Promise<BrowserGreState> {
  const state = await readGreState(page)
  if (!state) {
    throw new DriverFailure('environment', 'The GRE debug state is unavailable')
  }
  if (state.matchId !== matchId) {
    throw new DriverFailure(
      'advisor_unavailable',
      `Match changed from ${matchId} to ${state.matchId || '(none)'}`,
      { expected, actual: state.horizon },
    )
  }
  if (!sameHorizon(state.horizon, expected)) {
    throw new DriverFailure(
      'advisor_unavailable',
      'The advisor proposal is stale for the visible decision',
      { expected, actual: state.horizon },
    )
  }
  return state
}

async function visibleEnabled(locator: Locator): Promise<Locator[]> {
  const matches: Locator[] = []
  for (const item of await locator.all()) {
    if (
      (await item.isVisible().catch(() => false)) &&
      (await item.isEnabled(READ).catch(() => false))
    ) {
      matches.push(item)
    }
  }
  return matches
}

async function exactControl(locator: Locator, description: string): Promise<Locator> {
  const matches = await visibleEnabled(locator)
  if (matches.length !== 1) {
    throw new DriverFailure(
      'ui_missing',
      `Expected one visible enabled ${description}; found ${matches.length}`,
      {
        description,
        expectedLocator: description,
        visibleControls: await visibleControls(locator.page()),
      },
    )
  }
  return matches[0]!
}

async function click(
  page: Page,
  expected: { matchId: string; horizon: DecisionHorizon; deadline?: number },
  locator: Locator,
  description: string,
  intent: string,
  actions: VisibleInteraction[],
): Promise<void> {
  await requireHorizon(page, expected.matchId, expected.horizon)
  const control = await exactControl(locator, description)
  const remaining = expected.deadline == null ? undefined : expected.deadline - Date.now()
  const timeout =
    remaining == null
      ? VISIBLE_INTERACTION_TIMEOUT_MS
      : Math.min(remaining, VISIBLE_INTERACTION_TIMEOUT_MS)
  if (timeout != null && timeout <= 0) {
    throw new DriverFailure(
      'budget_exhausted',
      'Time budget exhausted before the visible interaction',
    )
  }
  let observed: string
  try {
    observed = (
      (await control.getAttribute('aria-label', { timeout }))?.trim() ||
      (await control.textContent({ timeout }))?.trim() ||
      description
    ).slice(0, 160)
    if (await control.evaluate((el) => el.hasAttribute('data-moving'), undefined, { timeout })) {
      await control.and(page.locator(':not([data-moving])')).waitFor({ state: 'visible', timeout })
      await requireHorizon(page, expected.matchId, expected.horizon)
    }
    await control.click({ timeout })
  } catch (_error) {
    if (expected.deadline != null && Date.now() >= expected.deadline) {
      throw new DriverFailure(
        'budget_exhausted',
        'Time budget exhausted during the visible interaction',
        { description },
      )
    }
    throw new DriverFailure(
      'advisor_unavailable',
      'The visible interaction became unavailable before activation',
      { description, cause: String(_error) },
    )
  }
  actions.push({
    at: new Date().toISOString(),
    control: description,
    observed,
    proposalIntent: intent,
  })
}

async function visibleControls(page: Page): Promise<Array<Record<string, string | null>>> {
  return page.locator('button, [role="button"]').evaluateAll((elements) =>
    elements
      .filter((element) => {
        const style = getComputedStyle(element)
        const rect = element.getBoundingClientRect()
        return (
          style.visibility !== 'hidden' &&
          style.display !== 'none' &&
          rect.width > 0 &&
          rect.height > 0
        )
      })
      .slice(0, 40)
      .map((element) => ({
        text: element.textContent?.trim().slice(0, 100) ?? '',
        ariaLabel: element.getAttribute('aria-label'),
        instanceId: element.getAttribute('data-instance-id'),
        actionKey: element.getAttribute('data-action-key'),
        targetIndex: element.getAttribute('data-target-index'),
        groupZoneType: element.getAttribute('data-group-zone-type'),
        groupSubZoneType: element.getAttribute('data-group-sub-zone-type'),
        ctoId: element.getAttribute('data-cto-id'),
        choiceId: element.getAttribute('data-choice-id'),
        prompt: element.closest('[data-prompt]')?.getAttribute('data-prompt') ?? null,
      })),
  )
}

function actionTuple(actionType: number, proposal: CopilotProposal): string {
  if (proposal.alternativeGrpId != null) {
    return `${actionType}:1${proposal.abilityGrpId == null ? '' : `:${proposal.abilityGrpId}`}`
  }
  if (proposal.abilityGrpId != null) {
    return `${actionType}:ability:${proposal.abilityGrpId}`
  }
  return `${actionType}:0`
}

function keyMatches(key: string, actionType: number, proposal: CopilotProposal): boolean {
  const fields = key.split(':').map(Number)
  return (
    fields.length >= 10 &&
    fields[0] === actionType &&
    fields[1] === proposal.card?.instanceId &&
    (proposal.abilityGrpId == null || fields[4] === proposal.abilityGrpId) &&
    (proposal.alternativeGrpId == null ? fields[7] === 0 : fields[7] === proposal.alternativeGrpId)
  )
}

async function cardAction(
  page: Page,
  proposal: CopilotProposal,
  expected: { matchId: string; horizon: DecisionHorizon },
  actions: VisibleInteraction[],
): Promise<void> {
  const actionType = ACTION_TYPES[proposal.intent]
  if (actionType == null || !proposal.card) {
    throw new DriverFailure(
      'driver_unsupported',
      `Proposal ${proposal.intent} lacks a supported card action identity`,
    )
  }
  const tuple = actionTuple(actionType, proposal)
  const card = page.locator(
    `[data-card][data-instance-id="${proposal.card.instanceId}"][data-action-tuples~="${tuple}"]`,
  )
  const menu = await card.and(page.locator('[aria-haspopup="dialog"]')).isVisible()
  await click(
    page,
    expected,
    card,
    `card-action:${proposal.card.instanceId}:${actionType}`,
    proposal.intent,
    actions,
  )

  if (!menu) {
    return
  }
  const chooser = page.locator('dialog[open]')
  await chooser.waitFor({ state: 'visible', timeout: VISIBLE_INTERACTION_TIMEOUT_MS })
  const exactKeys = await chooser
    .locator('[data-action-key]')
    .evaluateAll((elements) =>
      elements
        .map((element) => element.getAttribute('data-action-key'))
        .filter((value): value is string => value != null),
    )
  const matching = exactKeys.filter((key) => keyMatches(key, actionType, proposal))
  if (matching.length !== 1) {
    throw new DriverFailure(
      'ui_missing',
      `Expected one exact action choice; found ${matching.length}`,
      { exactKeys, proposal },
    )
  }
  await click(
    page,
    expected,
    chooser.locator(`[data-action-key="${matching[0]}"]`),
    `action-choice:${matching[0]}`,
    proposal.intent,
    actions,
  )
}

async function promptButton(
  page: Page,
  proposal: CopilotProposal,
  expected: { matchId: string; horizon: DecisionHorizon },
  name: string | RegExp,
  actions: VisibleInteraction[],
): Promise<void> {
  await click(
    page,
    expected,
    page.locator('[data-prompt]').getByRole('button', { name, exact: typeof name === 'string' }),
    `button:${String(name)}`,
    proposal.intent,
    actions,
  )
}

async function choicesById(
  page: Page,
  proposal: CopilotProposal,
  expected: { matchId: string; horizon: DecisionHorizon },
  ids: readonly number[],
  selector: (id: number) => string,
  actions: VisibleInteraction[],
): Promise<void> {
  for (const id of ids) {
    await click(
      page,
      expected,
      page.locator('[data-prompt]').locator(selector(id)),
      `choice:${id}`,
      proposal.intent,
      actions,
    )
  }
}

async function executePrompt(
  page: Page,
  proposal: CopilotProposal,
  expected: { matchId: string; horizon: DecisionHorizon },
  actions: VisibleInteraction[],
): Promise<void> {
  const ids =
    proposal.targets.length > 0
      ? proposal.targets.map((target) => target.instanceId)
      : proposal.responseIds
  switch (proposal.intent) {
    case 'target':
    case 'untarget': {
      const entries = Object.entries(proposal.targetGroups)
      if (entries.length > 0) {
        const targetCount = entries.reduce((count, [, targetIds]) => count + targetIds.length, 0)
        if (targetCount > 1) {
          throw new DriverFailure(
            'driver_unsupported',
            'Multiple target toggles require separate accepted prompt steps',
          )
        }
        const onlyId = entries[0]?.[1][0]
        const entity = proposal.targets.find((target) => target.instanceId === onlyId)
        if (
          entity?.kind === 'player' &&
          (await page
            .locator(
              'button[data-player-seat="' +
                entity.instanceId +
                '"][data-target-index="' +
                entries[0]![0] +
                '"]',
            )
            .count())
        ) {
          await click(
            page,
            expected,
            page.locator(
              'button[data-player-seat="' +
                entity.instanceId +
                '"][data-target-index="' +
                entries[0]![0] +
                '"]',
            ),
            'target seat:' + entity.instanceId,
            proposal.intent,
            actions,
          )
          return
        }
        if (entity?.kind === 'player' && !(await page.locator('[data-tabletop="pod"]').count())) {
          const label =
            entity.ownerSeat === proposal.seat || entity.instanceId === proposal.seat
              ? 'Target yourself'
              : 'Target opponent'
          await click(
            page,
            expected,
            page.getByRole('button', { name: label, exact: true }),
            `button:${label}`,
            proposal.intent,
            actions,
          )
          return
        }
        for (const [targetIndex, targetIds] of entries) {
          await choicesById(
            page,
            proposal,
            expected,
            targetIds,
            (id) => `[data-target-index="${targetIndex}"][data-instance-id="${id}"]`,
            actions,
          )
        }
        return
      }
      if (proposal.targets.length !== 1) {
        throw new DriverFailure(
          'driver_unsupported',
          `${proposal.intent} requires one target or targetGroups`,
        )
      }
      const target = proposal.targets[0]!
      const seatButton = page.locator(
        'button[data-player-seat="' + target.instanceId + '"].possible',
      )
      if (target.kind === 'player' && (await seatButton.count())) {
        await click(
          page,
          expected,
          seatButton,
          'target seat:' + target.instanceId,
          proposal.intent,
          actions,
        )
      } else if (
        target.kind === 'player' &&
        !(await page.locator('[data-tabletop="pod"]').count())
      ) {
        const label =
          target.ownerSeat === proposal.seat || target.instanceId === proposal.seat
            ? 'Target yourself'
            : 'Target opponent'
        await click(
          page,
          expected,
          page.getByRole('button', { name: label, exact: true }),
          `button:${label}`,
          proposal.intent,
          actions,
        )
      } else {
        await choicesById(
          page,
          proposal,
          expected,
          [target.instanceId],
          (id) => `button[data-instance-id="${id}"][aria-pressed]`,
          actions,
        )
      }
      return
    }
    case 'submit_targets':
      return promptButton(
        page,
        proposal,
        expected,
        /^(?:Confirm(?: \(\d+\))?|Choose none|Done|Submit targets)$/,
        actions,
      )
    case 'select_n': {
      // Trigger ordering has an explicit automatic response. Zero also
      // occurs in ordinary choice lists, where it must stay a real choice.
      const automatic = 'Let the game order them'
      if (
        ids.length === 1 &&
        ids[0] === 0 &&
        (await page
          .locator('[data-prompt="selectN"]')
          .getByRole('button', { name: automatic, exact: true })
          .isVisible())
      ) {
        return promptButton(page, proposal, expected, automatic, actions)
      }
      await choicesById(page, proposal, expected, ids, (id) => `[data-choice-id="${id}"]`, actions)
      return promptButton(
        page,
        proposal,
        expected,
        /^(?:Confirm(?: \(\d+\))?|Choose none|Done|Submit targets)$/,
        actions,
      )
    }
    case 'pay_cost':
      await choicesById(
        page,
        proposal,
        expected,
        ids,
        (id) => `[data-instance-id="${id}"]`,
        actions,
      )
      return promptButton(page, proposal, expected, /^(?:Done paying|Pay cost)$/, actions)
    case 'auto_tap':
      // The page only says to pay: the engine picks the taps, so the proposed solution is not chosen here.
      return promptButton(page, proposal, expected, /^(?:Done paying|Pay(?: .+)?)$/, actions)
    case 'search':
      await choicesById(
        page,
        proposal,
        expected,
        proposal.responseIds,
        (id) => `[data-instance-id="${id}"]`,
        actions,
      )
      return promptButton(page, proposal, expected, /^(?:Confirm \(\d+\)|Fail to find)$/, actions)
    case 'optional_action':
      return click(
        page,
        expected,
        page.locator(
          `[data-prompt] button[data-optional-response="${proposal.accept ? 'yes' : 'no'}"]`,
        ),
        `optional:${proposal.accept ? 'yes' : 'no'}`,
        proposal.intent,
        actions,
      )
    case 'keep_hand':
      return promptButton(page, proposal, expected, 'Keep hand', actions)
    case 'cancel':
      return promptButton(page, proposal, expected, 'Cancel', actions)
    case 'attack': {
      const pod = page.locator('[data-tabletop="pod"]')
      const isPod = (await pod.count()) > 0
      const opponentSeat = proposal.seat === 1 ? 2 : 1
      const opponentRecipient = `[data-recipient$=":${opponentSeat}:0"]`
      const offered = (id: number) =>
        page.locator(`[data-prompt="attackers"] [data-instance-id="${id}"]${opponentRecipient}`)
      if (!ids.length) {
        throw new DriverFailure('driver_unsupported', 'Attack proposal has no attackers')
      }
      for (const id of ids) {
        const recipient = proposal.attackRecipients?.find((r) => r.attackerId === id)
        const piece = pod.locator('button[data-piece][data-instance-id="' + id + '"]')
        if (isPod && (await piece.count())) {
          const selected = await piece.evaluate((el) => el.classList.contains('selected'))
          if (selected) {
            continue
          }
          const multiple = (await piece.getAttribute('data-defenders')) === 'multiple'
          if (multiple && !recipient) {
            throw new DriverFailure(
              'advisor_unavailable',
              'Attacker has multiple legal defenders and no Forge recipient',
            )
          }
          await click(page, expected, piece, 'attack:' + id, proposal.intent, actions)
          if (multiple && recipient) {
            const to = recipient.recipientId
            const defender = pod.locator(
              'button[data-defender-id="' +
                to +
                '"], button[data-piece].possible[data-instance-id="' +
                to +
                '"]',
            )
            await click(page, expected, defender, 'defender:' + to, proposal.intent, actions)
          }
          return
        }
        const podRow = pod.locator(
          `[data-prompt="attackers"] button[data-instance-id="${id}"][data-recipient]${recipient ? `[data-defender-id="${recipient.recipientId}"]` : ''}`,
        )
        const attacker = await exactControl(isPod ? podRow : offered(id), 'attacker:' + id)
        if (ids.length > 1 && (await attacker.getAttribute('aria-pressed', READ)) === 'true') {
          continue
        }
        const choosePlayer = (await attacker.getAttribute('data-defenders', READ)) === 'multiple'
        await click(page, expected, attacker, 'attack:' + id, proposal.intent, actions)
        if (choosePlayer) {
          await click(
            page,
            expected,
            page.locator('[data-prompt="attackers"] [data-player="opponent"]:enabled'),
            'defender:' + opponentSeat,
            proposal.intent,
            actions,
          )
        }
        return
      }
      return promptButton(
        page,
        proposal,
        expected,
        /^(?:Attack \d+|No attacks|Submit attackers)$/,
        actions,
      )
    }
    case 'submit_attackers':
      return promptButton(
        page,
        proposal,
        expected,
        /^(?:Attack \d+|No attacks|Submit attackers)$/,
        actions,
      )
    case 'block': {
      for (const { blocker, attacker } of proposal.blocks) {
        const from = blocker.instanceId,
          to = attacker.instanceId
        const paired = page.locator(
          `[data-tabletop="pod"] [data-prompt="blockers"] [data-instance-id="${from}"] button[data-instance-id="${to}"]`,
        )
        if (await paired.count()) {
          if ((await paired.getAttribute('aria-pressed', READ)) === 'true') {
            continue
          }
          await click(page, expected, paired, 'block:' + from + ':' + to, proposal.intent, actions)
          return
        }
        const source = page.locator(
          `[data-prompt="blockers"] [data-piece="blocker"][data-instance-id="${from}"][aria-pressed]`,
        )
        await exactControl(source, 'blocker:' + from)
        const prior = await source.getAttribute('data-blocking', READ)
        if (prior === String(to)) {
          continue
        }
        await click(page, expected, source, 'blocker:' + from, proposal.intent, actions)
        // Removing a different block is a complete engine decision.
        if (prior) {
          return
        }
        const target = page.locator(
          `[data-prompt="blockers"] [data-piece="attacker"][data-instance-id="${to}"][aria-pressed]`,
        )
        await click(page, expected, target, 'block:' + from + ':' + to, proposal.intent, actions)
        return
      }
      return promptButton(
        page,
        proposal,
        expected,
        /^(?:Confirm|No blocks|Submit blockers)$/,
        actions,
      )
    }
    case 'unblock':
      if (ids.length !== 1) {
        throw new DriverFailure('driver_unsupported', 'Unblock requires one blocker identity')
      }
      if (await page.locator('[data-tabletop="pod"]').count()) {
        return choicesById(
          page,
          proposal,
          expected,
          ids,
          (id) => `[data-instance-id="${id}"] button[aria-pressed="true"]`,
          actions,
        )
      }
      return choicesById(
        page,
        proposal,
        expected,
        ids,
        (id) => `[data-piece="blocker"][data-instance-id="${id}"][data-blocking]`,
        actions,
      )
    case 'submit_blockers':
      return promptButton(
        page,
        proposal,
        expected,
        /^(?:Confirm|No blocks|Submit blockers)$/,
        actions,
      )
    case 'modal': {
      if (proposal.ctoId == null) {
        throw new DriverFailure('driver_unsupported', 'Modal proposal is missing ctoId')
      }
      await choicesById(
        page,
        proposal,
        expected,
        proposal.modalGrpIds,
        (id) => `[data-cto-id="${proposal.ctoId}"][data-grp-id="${id}"]`,
        actions,
      )
      const submit = page
        .locator('[data-prompt]')
        .getByRole('button', { name: /^(?:Submit modes \(\d+\)|Continue without modes)$/ })
      if (await submit.isVisible().catch(() => false)) {
        await click(page, expected, submit, 'button:Submit modes', proposal.intent, actions)
      }
      return
    }
    case 'mana_type':
      for (const choice of proposal.manaTypes) {
        await click(
          page,
          expected,
          page.locator(
            `[data-mana-choice][data-cto-id="${choice.ctoId}"] button[data-mana-color="${choice.color}"]`,
          ),
          `mana:${choice.ctoId}:${choice.color}`,
          proposal.intent,
          actions,
        )
      }
      return promptButton(page, proposal, expected, 'Submit mana choices', actions)
    case 'optional_cost':
      if (proposal.ctoId == null) {
        throw new DriverFailure('driver_unsupported', 'Optional-cost proposal is missing ctoId')
      }
      return click(
        page,
        expected,
        page.locator(`[data-prompt] button[data-cto-id="${proposal.ctoId}"]`),
        `optional-cost:${proposal.ctoId}`,
        proposal.intent,
        actions,
      )
    case 'alternate_cost': {
      if (proposal.ctoId == null || proposal.responseIds.length !== 1) {
        throw new DriverFailure(
          'driver_unsupported',
          'Alternate-cost proposal lacks exact option identity',
        )
      }
      return click(
        page,
        expected,
        page.locator(
          `[data-prompt] button[data-cto-id="${proposal.ctoId}"][data-choice-id="${proposal.responseIds[0]}"]`,
        ),
        `alternate-cost:${proposal.ctoId}:${proposal.responseIds[0]}`,
        proposal.intent,
        actions,
      )
    }
    case 'numeric':
      return executeNumeric(page, proposal, expected, actions)
    case 'order':
      await choicesById(
        page,
        proposal,
        expected,
        proposal.responseIds,
        (id) => `[data-instance-id="${id}"]`,
        actions,
      )
      return promptButton(page, proposal, expected, 'Confirm order', actions)
    case 'distribute':
      return executeDistribution(page, proposal, expected, actions)
    case 'assign_damage':
      return executeCombatDamage(page, proposal, expected, actions)
    case 'group':
      if (proposal.groupAssignments.length === 0) {
        throw new DriverFailure(
          'driver_unsupported',
          'Group proposal does not identify destination groups',
        )
      }
      for (const assignment of proposal.groupAssignments) {
        for (const instanceId of assignment.instanceIds) {
          const kept = page.locator(
            `[data-prompt="group"] [data-piece="hand"][data-instance-id="${instanceId}"][data-group-zone-type]`,
          )
          if (await kept.isVisible()) {
            const options = (await kept.getAttribute('data-group-options', READ))?.split(' ')
            if (!options?.includes(assignment.zoneType + '/' + assignment.subZoneType)) {
              throw new DriverFailure('ui_missing', 'Card does not offer the requested destination')
            }
            const matches =
              Number(await kept.getAttribute('data-group-zone-type', READ)) ===
                assignment.zoneType &&
              Number(await kept.getAttribute('data-group-sub-zone-type', READ)) ===
                assignment.subZoneType
            if (!matches) {
              await click(page, expected, kept, 'group:' + instanceId, proposal.intent, actions)
            }
            continue
          }
          const destination = page.locator(
            `[data-prompt="group"] [data-instance-id="${instanceId}"] button[data-group-zone-type="${assignment.zoneType}"][data-group-sub-zone-type="${assignment.subZoneType}"]`,
          )
          const control = await exactControl(
            destination,
            `group:${instanceId}:${assignment.zoneType}:${assignment.subZoneType}`,
          )
          if ((await control.getAttribute('aria-pressed', READ)) !== 'true') {
            await click(
              page,
              expected,
              destination,
              `group:${instanceId}:${assignment.zoneType}:${assignment.subZoneType}`,
              proposal.intent,
              actions,
            )
          }
        }
      }
      return promptButton(page, proposal, expected, /^(?:Confirm|Done)$/, actions)
    case 'choose_starting_player':
    case 'perform':
      throw new DriverFailure(
        'driver_unsupported',
        `Visible execution is not implemented for ${proposal.intent}`,
      )
    case 'select_replacement':
      if (proposal.replacementEffectId == null) {
        throw new DriverFailure(
          'driver_unsupported',
          'Replacement proposal is missing replacementEffectId',
        )
      }
      return click(
        page,
        expected,
        page.locator(
          `[data-prompt="replacement"] [data-replacement-effect-id="${proposal.replacementEffectId}"]`,
        ),
        `replacement:${proposal.replacementEffectId}`,
        proposal.intent,
        actions,
      )
    default:
      throw new DriverFailure('driver_unsupported', `Unknown proposal intent: ${proposal.intent}`)
  }
}

async function executeCombatDamage(
  page: Page,
  proposal: CopilotProposal,
  expected: { matchId: string; horizon: DecisionHorizon },
  actions: VisibleInteraction[],
): Promise<void> {
  if (proposal.combatDamageAssignments.length === 0) {
    throw new DriverFailure(
      'driver_unsupported',
      'Combat-damage proposal does not identify exact assignments',
    )
  }
  const prompt = page.locator('[data-prompt="assignDamage"]')
  const visiblePairs = await prompt
    .locator('[data-damage-assigner-id] [data-damage-recipient-id]')
    .evaluateAll((rows) =>
      rows.map((row) => ({
        assignerId: Number(
          row.closest('[data-damage-assigner-id]')?.getAttribute('data-damage-assigner-id'),
        ),
        recipientId: Number(row.getAttribute('data-damage-recipient-id')),
      })),
    )
  const requested = proposal.combatDamageAssignments.flatMap((assigner) =>
    assigner.recipients.map((recipient) => ({
      assignerId: assigner.assignerId,
      recipientId: recipient.recipientId,
      amount: recipient.amount,
    })),
  )
  const pairKey = (value: { assignerId: number; recipientId: number }) =>
    `${value.assignerId}:${value.recipientId}`
  const visibleKeys = visiblePairs.map(pairKey).sort()
  const requestedKeys = requested.map(pairKey).sort()
  if (
    new Set(visibleKeys).size !== visibleKeys.length ||
    new Set(requestedKeys).size !== requestedKeys.length ||
    visibleKeys.join() !== requestedKeys.join()
  ) {
    throw new DriverFailure(
      'driver_unsupported',
      'Combat-damage proposal does not match the complete visible assignment map',
      { visiblePairs, requested },
    )
  }
  const pending: Array<{ assignment: (typeof requested)[number]; current: number }> = []
  for (const assignment of requested) {
    if (!Number.isSafeInteger(assignment.amount) || assignment.amount < 0) {
      throw new DriverFailure(
        'driver_unsupported',
        'Combat-damage proposal contains an invalid amount',
        { assignment },
      )
    }
    const row = prompt.locator(
      `[data-damage-assigner-id="${assignment.assignerId}"] [data-damage-recipient-id="${assignment.recipientId}"]`,
    )
    const currentAttribute = await row.getAttribute('data-assigned-damage', READ)
    if (currentAttribute == null) {
      throw new DriverFailure('ui_missing', 'Combat-damage control has no current amount', {
        assignment,
      })
    }
    const current = Number(currentAttribute)
    if (!Number.isSafeInteger(current) || current < 0) {
      throw new DriverFailure('ui_missing', 'Combat-damage control has no valid current amount', {
        assignment,
      })
    }
    pending.push({ assignment, current })
  }
  const adjust = async (entry: (typeof pending)[number], direction: 1 | -1): Promise<void> => {
    const { assignment } = entry
    const row = prompt.locator(
      `[data-damage-assigner-id="${assignment.assignerId}"] [data-damage-recipient-id="${assignment.recipientId}"]`,
    )
    let { current } = entry
    while (current !== assignment.amount) {
      const control =
        direction > 0
          ? row.locator('button[aria-label^="Assign 1 damage to "]')
          : row.locator('button[aria-label^="Remove 1 damage from "]')
      await click(
        page,
        expected,
        control,
        `combat-damage:${assignment.assignerId}:${assignment.recipientId}:${direction > 0 ? '+' : '-'}1`,
        proposal.intent,
        actions,
      )
      const updated = Number(await row.getAttribute('data-assigned-damage', READ))
      if (updated !== current + direction) {
        throw new DriverFailure('stalled', 'Combat-damage control did not change by one', {
          assignment,
          current,
          updated,
          interactions: actions,
        })
      }
      current = updated
    }
  }
  for (const entry of pending.filter(({ assignment, current }) => assignment.amount < current)) {
    await adjust(entry, -1)
  }
  for (const entry of pending.filter(({ assignment, current }) => assignment.amount > current)) {
    await adjust(entry, 1)
  }
  const finalAssignments = await prompt
    .locator('[data-damage-assigner-id] [data-damage-recipient-id]')
    .evaluateAll((rows) =>
      rows.map((row) => ({
        assignerId: Number(
          row.closest('[data-damage-assigner-id]')?.getAttribute('data-damage-assigner-id'),
        ),
        recipientId: Number(row.getAttribute('data-damage-recipient-id')),
        amount: Number(row.getAttribute('data-assigned-damage')),
      })),
    )
  const finalKeys = finalAssignments.map(pairKey).sort()
  if (
    new Set(finalKeys).size !== finalKeys.length ||
    finalKeys.join() !== requestedKeys.join() ||
    finalAssignments.some(
      (actual) =>
        requested.find((item) => pairKey(item) === pairKey(actual))?.amount !== actual.amount,
    )
  ) {
    throw new DriverFailure(
      'stalled',
      'Visible combat-damage assignments do not match the advisor proposal',
      { requested, finalAssignments, interactions: actions },
    )
  }
  return promptButton(page, proposal, expected, 'Assign damage', actions)
}

async function executeNumeric(
  page: Page,
  proposal: CopilotProposal,
  expected: { matchId: string; horizon: DecisionHorizon },
  actions: VisibleInteraction[],
): Promise<void> {
  if (proposal.numericValue == null) {
    throw new DriverFailure('driver_unsupported', 'Numeric proposal is missing numericValue')
  }
  const currentLabel = await page
    .locator(
      '[data-prompt] [aria-label^="X is "], [data-prompt] [aria-label^="Amount is "], [data-prompt="numericInput"] strong[aria-label*=" is "]',
    )
    .getAttribute('aria-label', READ)
    .catch(() => null)
  if (!currentLabel) {
    if (proposal.ctoId != null) {
      return click(
        page,
        expected,
        page.locator(
          `[data-prompt] button[data-cto-id="${proposal.ctoId}"][data-choice-id="${proposal.numericValue}"]`,
        ),
        `numeric:${proposal.numericValue}`,
        proposal.intent,
        actions,
      )
    }
    throw new DriverFailure('ui_missing', 'Numeric value control is missing')
  }
  // A cost X names its controls as X, an effect amount as an amount, and a distributing
  // ability as what it divides.
  const prefix = currentLabel.slice(0, currentLabel.lastIndexOf(' is ') + 4)
  const noun = prefix.slice(0, -4).replace(/^Amount$/, 'amount')
  let current = Number(currentLabel.replace(prefix, ''))
  const direction = proposal.numericValue > current ? 1 : -1
  while (current !== proposal.numericValue) {
    const label = `${direction > 0 ? 'Increase' : 'Decrease'} ${noun}`
    await promptButton(page, proposal, expected, label, actions)
    const updated = await page
      .locator(`[data-prompt] [aria-label^="${prefix}"]`)
      .getAttribute('aria-label', READ)
    const next = Number(updated?.replace(prefix, ''))
    if (!Number.isFinite(next) || next === current) {
      throw new DriverFailure('stalled', `Numeric control did not advance from ${current}`)
    }
    current = next
    if (
      (direction > 0 && current > proposal.numericValue) ||
      (direction < 0 && current < proposal.numericValue)
    ) {
      throw new DriverFailure(
        'driver_unsupported',
        `Numeric step skipped requested value ${proposal.numericValue}`,
      )
    }
  }
  const submit =
    noun === 'X' ? `Choose X = ${proposal.numericValue}` : `Choose ${proposal.numericValue}`
  return promptButton(page, proposal, expected, submit, actions)
}

async function executeDistribution(
  page: Page,
  proposal: CopilotProposal,
  expected: { matchId: string; horizon: DecisionHorizon },
  actions: VisibleInteraction[],
): Promise<void> {
  for (const amount of proposal.distribution) {
    const row = page.locator(
      `[data-prompt="distribution"] [data-instance-id="${amount.instanceId}"]`,
    )
    const value = Number(
      await row
        .locator('strong')
        .textContent(READ)
        .catch(() => Number.NaN),
    )
    if (!Number.isFinite(value)) {
      throw new DriverFailure(
        'ui_missing',
        `Distribution row ${amount.instanceId} has no current amount`,
      )
    }
    const delta = amount.amount - value
    for (let index = 0; index < Math.abs(delta); index += 1) {
      const label = delta > 0 ? /^Increase / : /^Decrease /
      await click(
        page,
        expected,
        row.getByRole('button', { name: label }),
        `distribution:${amount.instanceId}:${delta > 0 ? '+' : '-'}1`,
        proposal.intent,
        actions,
      )
    }
  }
  return promptButton(page, proposal, expected, 'Confirm split', actions)
}

export async function executeProposal(
  page: Page,
  proposal: CopilotProposal,
  expected: { matchId: string; horizon: DecisionHorizon; deadline?: number },
): Promise<{ actions: VisibleInteraction[] }> {
  if (proposal.intent === 'unrealizable') {
    throw new DriverFailure(
      'advisor_unavailable',
      proposal.reason ?? 'Advisor returned an unrealizable proposal',
      { proposal },
    )
  }
  if (
    proposal.promptKey !== expected.horizon.promptKey ||
    proposal.gameStateId !== expected.horizon.gameStateId ||
    proposal.respId !== expected.horizon.respId
  ) {
    throw new DriverFailure(
      'advisor_unavailable',
      'Advisor response does not match the requested decision horizon',
      { expected: expected.horizon, proposal },
    )
  }
  await requireHorizon(page, expected.matchId, expected.horizon)
  const actions: VisibleInteraction[] = []
  try {
    if (proposal.intent === 'pass') {
      const pass = page.getByRole('button', { name: /^(Pass|Resolve|To combat)$/ })
      await click(page, expected, pass, 'button:Pass', proposal.intent, actions)
    } else if (proposal.intent in ACTION_TYPES) {
      await cardAction(page, proposal, expected, actions)
    } else {
      await executePrompt(page, proposal, expected, actions)
    }
  } catch (error) {
    if (actions.length === 0) {
      const state = await readGreState(page)
      if (state && !sameHorizon(state.horizon, expected.horizon)) {
        // A control the board has moved past is stale advice, not a missing control.
        throw new DriverFailure(
          'advisor_unavailable',
          'The board moved on before any visible interaction',
          { expected: expected.horizon, actual: state.horizon, cause: String(error) },
        )
      }
    }
    if (error instanceof DriverFailure) {
      throw new DriverFailure(error.classification, error.message, {
        ...error.details,
        interactions: actions,
      })
    }
    throw error
  }
  return { actions }
}
