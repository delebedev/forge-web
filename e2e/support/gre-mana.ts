import { expect, type Page } from '@playwright/test'
import { ActionType } from '../../src/engine/generated/gre'
import { manaColorLabel } from '../../src/engine/state/gre-labels'
import {
  legalActionIdentityKey,
  legalActionKey,
  type LegalAction,
} from '../../src/engine/state/gre-view-types'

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
  return page.locator(
    (zone ? [zone] : ['hand', 'battlefield'])
      .map((z) => `[data-zone=${JSON.stringify(z)}][data-owner="self"] ${selector}`)
      .join(', '),
  )
}

export async function activateMana(page: Page, spec: ManaStep) {
  const sources = manaSource(page, spec.card)
  await expect(sources.first()).toBeVisible({ timeout: 10_000 })
  const actions: LegalAction[] = await page.evaluate(async () => {
    const path = '/src/engine/runtime/gre-store.ts'
    const { greStore } = await import(path)
    return greStore.legalActions
  })
  const offer = manaAction(actions, spec)
  const source = sources.and(page.locator(`[data-instance-id="${offer.instanceId}"]`))
  const before = await page.evaluate(() => window.__greState()?.horizon?.respId)
  expect(before).toBeGreaterThan(0)
  await source.click({ timeout: 5_000 })
  const chooser = page.getByRole('dialog', { name: `Choose an action for ${spec.card}` })
  if (await chooser.isVisible()) {
    await chooser.locator(`[data-action-key="${legalActionKey(offer)}"]`).click({ timeout: 5_000 })
  }
  await expect
    .poll(() => page.evaluate(() => window.__greState()?.horizon?.respId))
    .toBeGreaterThan(before!)
}
