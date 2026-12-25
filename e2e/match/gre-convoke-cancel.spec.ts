import { authenticateShell, expect, handZone } from '../support/gre-test'
import { test } from '../support/demo-test'
import { startPuzzle, startScenario } from '../support/gre-scenario'
import { hideCardArt } from '../support/card-art'

/**
 * Catches a payment window that traps the player: with convoke, improvise or waterbend the only way on
 * was to pay. The page and the engine must agree on Cancel over two payment requests, so that the spell
 * is back in hand and nothing stays tapped, which neither a component nor an engine test shows alone.
 */
test('a convoke spell can be taken back after a creature was chosen to help pay', async ({
  page,
}) => {
  test.setTimeout(180_000)
  await hideCardArt(page)
  await authenticateShell(page, 'convoke-cancel')
  await startScenario(page, 'convoke-cancel')
  const wurm = handZone(page).filter({ hasText: 'Siege Wurm' })
  const payment = page.locator('[data-prompt="payCosts"]')
  const bears = payment.getByRole('button', { name: 'Grizzly Bears', exact: true })
  const cancel = payment.getByRole('button', { name: 'Cancel', exact: true })
  const takeBack = [() => cancel.click(), () => page.keyboard.press('Escape')]

  for (const press of takeBack) {
    await wurm.click()
    await bears.click()
    await expect(bears).toHaveCount(0)
    await expect(cancel).toBeEnabled()
    await press()
    await expect(payment).toHaveCount(0)
    await expect
      .poll(() => page.evaluate(() => window.__greState()!.actions))
      .toContainEqual(expect.stringContaining('Siege Wurm'))
    await expect(wurm).toBeVisible()
    const state = await page.evaluate(() => window.__greState()!)
    expect(state.stack).toEqual([])
    expect(state.board.you.filter((card) => card.tapped)).toEqual([])
    expect(state.diagnostics.errorCount).toBe(0)
  }
})

/**
 * The engine pays on Cancel once no cost is left, or once nothing is left to choose and mana covers the
 * rest. The window must offer only Done paying there; this fails if the engine describes them differently.
 */
for (const { id, name, hand, field, source, choose, tapped } of [
  {
    id: 'convoke-nothing-left',
    name: 'nothing is left to pay',
    hand: 'Siege Wurm',
    field: `${'Forest;'.repeat(7)}${'Grizzly Bears;'.repeat(7)}`.slice(0, -1),
    source: 'Siege Wurm',
    choose: Array<string>(7).fill('Grizzly Bears'),
    tapped: Array<string>(7).fill('Grizzly Bears'),
  },
  {
    id: 'waterbend-lands-left',
    name: 'only lands can pay the rest',
    hand: 'Plains',
    field: 'Giant Koi;Coral Merfolk;Island;Island;Island',
    source: 'Giant Koi',
    choose: ['Coral Merfolk', 'Giant Koi'],
    tapped: ['Coral Merfolk', 'Giant Koi', 'Island'],
  },
]) {
  test(`a payment offers no Cancel once ${name}`, async ({ page }) => {
    test.setTimeout(180_000)
    await hideCardArt(page)
    await authenticateShell(page, 'convoke-cancel')
    await startPuzzle(
      page,
      id,
      `[metadata]
Name:${name}
Goal:Survive
Turns:5
Difficulty:Easy
Description:Choose every permanent that can help pay.

[state]
ActivePlayer=Human
ActivePhase=Main1
HumanLife=20
AILife=20
humanhand=${hand}
humanbattlefield=${field}
humanlibrary=Forest;Forest;Forest
ailibrary=Mountain;Mountain;Mountain
`,
    )
    const payment = page.locator('[data-prompt="payCosts"]')
    const cancel = payment.getByRole('button', { name: 'Cancel', exact: true })
    await page.locator(`[data-board] [data-card="${source}"]`).first().click()
    for (let left = choose.length; left > 0; left--) {
      await expect(cancel).toBeEnabled()
      const candidate = payment.getByRole('button', {
        name: choose[choose.length - left]!,
        exact: true,
      })
      const before = await candidate.count()
      await candidate.first().click()
      await expect(candidate).toHaveCount(before - 1)
    }
    const done = payment.getByRole('button', { name: 'Done paying', exact: true })
    await expect(done).toBeEnabled()
    await expect(cancel).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(done).toBeEnabled()
    await done.click()
    await expect
      .poll(() =>
        page.evaluate(() =>
          window.__greState!()!
            .board.you.filter((card) => card.tapped)
            .map((card) => card.name)
            .sort(),
        ),
      )
      .toEqual(tapped)
  })
}
