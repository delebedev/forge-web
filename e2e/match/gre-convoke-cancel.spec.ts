import { authenticateShell, expect, handZone } from '../support/gre-test'
import { test } from '../support/demo-test'
import { startScenario } from '../support/gre-scenario'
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
    await bears.first().click()
    await expect(bears).toHaveCount(6)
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
