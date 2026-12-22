import type { Locator, Page } from '@playwright/test'
import { AllowCancel } from '../../client/src/engine/generated/gre'
import { isRecord } from '../../client/src/engine/state/gre-records'
import type { TranscriptBundle } from '../../client/src/engine/replay/gre-transcript'
import { readBrowserJournal } from './gre-browser-observations'

const PROMPTS: Record<string, { selector: string; field: string }> = {
  AssignDamageReq: { selector: 'assignDamage', field: 'assignDamageReq' },
  CastingTimeOptionsReq: { selector: 'castingOptions', field: 'castingTimeOptionsReq' },
  DeclareAttackersReq: { selector: 'attackers', field: 'declareAttackersReq' },
  DeclareBlockersReq: { selector: 'blockers', field: 'declareBlockersReq' },
  DistributionReq: { selector: 'distribution', field: 'distributionReq' },
  GroupReq: { selector: 'group', field: 'groupReq' },
  NumericInputReq: { selector: 'numericInput', field: 'numericInputReq' },
  OptionalActionMessage: { selector: 'optionalAction', field: 'optionalActionMessage' },
  OrderReq: { selector: 'order', field: 'orderReq' },
  PayCostsReq: { selector: 'payCosts', field: 'payCostsReq' },
  SearchFromGroupsReq: { selector: 'search', field: 'searchFromGroupsReq' },
  SearchReq: { selector: 'search', field: 'searchReq' },
  SelectNReq: { selector: 'selectN', field: 'selectNReq' },
  SelectTargetsReq: { selector: 'targets', field: 'selectTargetsReq' },
  StringInputReq: { selector: 'cardNameInput', field: 'stringInputReq' },
}

type PromptSpec = { type: string; promptId?: number; allowCancel?: boolean }

function promptSpec(value: unknown): PromptSpec {
  if (typeof value === 'string' && Object.hasOwn(PROMPTS, value)) {
    return { type: value }
  }
  if (isRecord(value)) {
    const { type, prompt_id: promptId, allow_cancel: allowCancel } = value
    if (
      typeof type === 'string' &&
      Object.hasOwn(PROMPTS, type) &&
      (promptId == null ||
        (typeof promptId === 'number' && Number.isInteger(promptId) && promptId >= 0)) &&
      (allowCancel == null || typeof allowCancel === 'boolean') &&
      Object.keys(value).every((key) => ['type', 'prompt_id', 'allow_cancel'].includes(key))
    ) {
      return { type, promptId: promptId ?? undefined, allowCancel: allowCancel ?? undefined }
    }
  }
  throw new Error(`Unsupported browser acceptance prompt: ${JSON.stringify(value)}`)
}

export function promptType(value: unknown): string {
  return promptSpec(value).type
}

export function promptLocator(page: Page, type: string): Locator {
  const { selector } = PROMPTS[promptType(type)]
  if (type === 'PayCostsReq') {
    return page.locator('[data-prompt="payCosts"], [data-prompt="selectN"]')
  }
  if (type === 'OptionalActionMessage') {
    // An optional payment ("unless pays", ward) may arrive as a payment the player can decline,
    // and a free cast as a cast offered by name on the board.
    return page
      .locator(
        '[data-prompt="optionalAction"], [data-prompt="payCosts"]:has([data-optional-response])',
      )
      .or(freeCastHeading(page))
  }
  return page.locator(`[data-prompt="${selector}"]`)
}

/** The board's heading for a cast offered while an effect resolves. */
export function freeCastHeading(page: Page): Locator {
  return page.getByRole('heading', { name: /without paying its mana cost\?$/ })
}

export function promptJournalMatches(
  journal: Pick<TranscriptBundle, 'batches' | 'status'> | null,
  request: { respId: number; gameStateId: number },
  value: unknown,
): boolean {
  if (!journal || journal.status?.truncated) {
    throw new Error('Browser acceptance prompt requires an available, untruncated replay journal')
  }
  const spec = promptSpec(value)
  const field = PROMPTS[spec.type].field
  for (let index = journal.batches.length - 1; index >= 0; index -= 1) {
    const message = [...journal.batches[index].messages]
      .reverse()
      .find(
        (entry) =>
          isRecord(entry) &&
          entry['msgId'] === request.respId &&
          (!entry['gameStateId'] || entry['gameStateId'] === request.gameStateId),
      )
    if (!isRecord(message)) {
      continue
    }
    const prompt = message['prompt']
    return (
      isRecord(message[field]) &&
      (spec.promptId == null ||
        (isRecord(prompt) ? (prompt['promptId'] ?? 0) : 0) === spec.promptId) &&
      (spec.allowCancel == null ||
        (message['allowCancel'] === AllowCancel.Abort) === spec.allowCancel)
    )
  }
  return false
}

export async function promptVisible(page: Page, value: unknown): Promise<boolean> {
  const spec = promptSpec(value)
  const prompt = promptLocator(page, spec.type)
  if (!(await prompt.isVisible())) {
    return false
  }
  const kind = PROMPTS[spec.type].selector
  if (
    spec.promptId == null &&
    spec.allowCancel == null &&
    kind !== 'search' &&
    kind !== 'selectN' &&
    kind !== 'payCosts'
  ) {
    return true
  }

  const state = await page.evaluate(() => window.__greState?.())
  const horizon = state?.horizon
  if (!horizon || state.presentationLagging || state.prompt?.waiting) {
    return false
  }
  if (horizon.kind !== kind && !(kind === 'payCosts' && horizon.kind === 'selectN')) {
    return false
  }
  const matches = promptJournalMatches(await readBrowserJournal(page), horizon, value)
  if (!matches) {
    return false
  }
  if (spec.allowCancel != null) {
    const cancel = prompt.getByRole('button', { name: 'Cancel', exact: true })
    const offered = await cancel.isVisible()
    if (offered !== spec.allowCancel || (offered && !(await cancel.isEnabled()))) {
      return false
    }
  }
  return page.evaluate((key) => {
    const current = window.__greState?.()
    return current?.horizon?.promptKey === key && !current.prompt?.waiting
  }, horizon.promptKey)
}

export type StaticChoiceSpec = { id: number; label?: string }

export function staticChoiceLocator(prompt: Locator, spec: StaticChoiceSpec): Locator {
  if (
    !Number.isInteger(spec?.id) ||
    spec.id < 0 ||
    (spec.label != null && (typeof spec.label !== 'string' || !spec.label.trim()))
  ) {
    throw new Error(`Unsupported browser static choice: ${JSON.stringify(spec)}`)
  }
  const choice = prompt.locator(`button[data-choice-id="${spec.id}"]:not([data-instance-id])`)
  return spec.label == null
    ? choice
    : choice.and(prompt.getByRole('button', { name: spec.label, exact: true }))
}
