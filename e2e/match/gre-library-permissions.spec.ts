import { expect, authenticateShell } from '../support/gre-test'
import { test, recordDemos, readyForVideo } from '../support/demo-test'
import { startScenario } from '../support/gre-scenario'
import { activate } from '../support/gre-acceptance'
import { castSpell } from '../support/gre-actions'

for (const zone of ['Graveyard', 'Exile'] as const) {
  test(`open ${zone} viewer follows Relic resolution`, async ({ page }, info) => {
    test.setTimeout(180_000)
    await authenticateShell(page)
    await startScenario(page, 'live-zone-viewer')
    await page.getByRole('button', { name: 'Board options', exact: true }).click()
    await page.getByRole('checkbox', { name: 'Hide card art', exact: true }).check()
    await page.keyboard.press('Escape')
    readyForVideo.add(page)
    await page.getByRole('button', { name: 'Full control', exact: true }).click()
    await activate(page, { card: 'Relic of Progenitus', ability_index: 1 })
    await page.getByRole('button', { name: /^Your zones,/ }).click()
    const viewer = page.getByRole('dialog', { name: 'Your zones' })
    const corpse = viewer.locator(
      '[data-zone="' + zone.toLowerCase() + '"][data-owner="self"] [data-card="Walking Corpse"]',
    )
    await expect(corpse).toHaveCount(zone === 'Graveyard' ? 1 : 0)
    await page.screenshot({ path: info.outputPath('before-resolution.png') })
    if (recordDemos) {
      await page.waitForTimeout(1000)
    }
    // Advance the engine while the inspection dialog retains pointer focus.
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const state = await page.evaluate(() => window.__greState()!)
      if (state.counts.you.graveyard === 0) {
        break
      }
      expect((await page.evaluate(() => window.__greActWait('pass'))).ok).toBe(true)
    }
    await expect.poll(() => page.evaluate(() => window.__greState()!.counts.you.graveyard)).toBe(0)
    await page.screenshot({ path: info.outputPath('after-resolution.png') })
    if (recordDemos) {
      await page.waitForTimeout(1000)
    }
    await expect(corpse).toHaveCount(zone === 'Graveyard' ? 0 : 1)
    await viewer.getByRole('button', { name: 'Return to table', exact: true }).click()
    await castSpell(page, {
      card: 'Grizzly Bears',
      until: { zone_contains: { side: 'ours', zone: 'battlefield', card: 'Grizzly Bears' } },
    })
    expect((await page.evaluate(() => window.__greState()!)).diagnostics.errorCount).toBe(0)
    await page.screenshot({ path: info.outputPath('continued-play.png') })
    if (recordDemos) {
      await page.waitForTimeout(1000)
    }
  })
}
