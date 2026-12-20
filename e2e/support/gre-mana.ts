import { expect, type Page } from '@playwright/test'
import { completionState } from './gre-action-completion'
import type { ActionCompletionState } from './action-completion'
import { ActionType, ZoneType } from '../../client/src/engine/generated/gre'
import { manaColorLabel } from '../../client/src/engine/state/gre-labels'
import {
  legalActionIdentityKey,
  legalActionKey,
  type LegalAction,
} from '../../client/src/engine/state/gre-view-types'

export type ManaStep = { card: string; ability_index?: number; color?: string }

// The YAML indexes offers. Web expands a single offer into one control per color.
export function manaAction(actions: LegalAction[], spec: ManaStep): LegalAction {
  const offers = new Map<string, LegalAction[]>()
  for (const action of actions) {
    if (action.actionType !== ActionType.ActivateMana || action.cardName !== spec.card) {
      continue
    }
    const key = legalActionIdentityKey(action)
    const group = offers.get(key) ?? []
    group.push(action)
    offers.set(key, group)
  }
  const group = [...offers.values()][spec.ability_index ?? 0]
  if (!group) {
    throw new Error(`No mana offer for ${JSON.stringify(spec)}`)
  }
  const color = spec.color?.toLowerCase()
  const matches =
    color === undefined
      ? group
      : group.filter((action) =>
          action.manaColor == null
            ? action.label.toLowerCase().endsWith(`(${color})`)
            : manaColorLabel(action.manaColor).toLowerCase() === color,
        )
  if (matches.length !== 1) {
    throw new Error(`Expected one mana control for ${JSON.stringify(spec)}, got ${matches.length}`)
  }
  return matches[0]!
}

export function manaSource(page: Page, card: string, zone?: string) {
  const selector = `[data-card=${JSON.stringify(card)}][data-action-types~="${ActionType.ActivateMana}"]`
  if (zone && zone !== 'hand' && zone !== 'battlefield') {
    const source = new Map([
      ['graveyard', ZoneType.Graveyard],
      ['exile', ZoneType.Exile],
      ['library', ZoneType.Library],
      ['command', ZoneType.Command],
    ]).get(zone)
    if (source == null) {
      throw new Error(`Unsupported browser mana zone: ${zone}`)
    }
    return page.locator(`[data-non-hand-action][data-source-zone="${source}"] ${selector}`)
  }
  const main = (zone ? [zone] : ['hand', 'battlefield']).map(
    (z) => `[data-zone=${JSON.stringify(z)}][data-owner="self"] ${selector}`,
  )
  // Even after a source moves, a re-offered action can appear on the non-hand rail.
  if (!zone) {
    main.push(`[data-non-hand-action] ${selector}`)
  }
  return page.locator(main.join(', '))
}

export function manaSettled(
  before: ActionCompletionState,
  current: ActionCompletionState,
): boolean {
  if (current.errors > before.errors) {
    throw new Error('Mana activation was rejected')
  }
  return (
    !current.waiting &&
    !current.lagging &&
    (current.terminal ||
      (current.connected && current.decision != null && current.request > before.request))
  )
}

export async function activateMana(page: Page, spec: ManaStep) {
  const sources = manaSource(page, spec.card)
  await expect(sources.first()).toBeVisible({ timeout: 10_000 })
  const before = await completionState(page)
  expect(before.kind).toBe('actions')
  const actions: LegalAction[] = await page.evaluate(async () => {
    const path = '/src/engine/runtime/gre-store.ts'
    const { greStore } = await import(path)
    return greStore.legalActions
  })
  const offer = manaAction(actions, spec)
  const source = sources.and(page.locator(`[data-instance-id="${offer.instanceId}"]`))
  expect((await completionState(page)).decision).toBe(before.decision)
  await source.click({ timeout: 5_000 })
  const chooser = page
    .getByRole('dialog', { name: `Choose an action for ${spec.card}` })
    .or(page.getByLabel(`${spec.card} actions`, { exact: true }))
  if (
    actions.filter((a) => a.instanceId === offer.instanceId).length > 1 ||
    (await chooser.isVisible())
  ) {
    await expect(chooser).toBeVisible()
    await chooser.locator(`[data-action-key="${legalActionKey(offer)}"]`).click({ timeout: 5_000 })
  }
  await expect.poll(async () => manaSettled(before, await completionState(page))).toBe(true)
}
