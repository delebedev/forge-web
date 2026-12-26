import { clickVisibleCard } from '../support/gre-acceptance'
import { startScenario } from '../support/gre-scenario'
import { expect, test } from '../support/gre-test'

test('ward keeps the cause, target and payment separate in a four-player game', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await startScenario(page, 'pod-ward', 42)
  const stack = page.getByRole('complementary', { name: 'Stack' })
  const bolt = stack.locator('[data-card="Lightning Bolt"]')
  const vren = page.locator('[data-piece][data-card="Vren, the Relentless"]')
  const trigger = stack.locator('[data-card="Vren, the Relentless"]')
  await page.getByRole('button', { name: 'Full control' }).click()
  await clickVisibleCard(page.locator('[data-piece="hand"][data-card="Lightning Bolt"]'))
  await expect(vren).toHaveAttribute('data-target-index', /\d+/)
  await clickVisibleCard(vren)
  await expect(trigger).toHaveAccessibleName(/Triggered by Lightning Bolt/)
  await expect(bolt).toHaveAccessibleName(/Target: Vren, the Relentless/)
  const cause = page.locator('[data-kind="cause"] [data-from]')
  const target = page.locator('[data-kind="spell"] [data-from]')
  await expect(cause).toHaveAttribute('data-to', (await bolt.getAttribute('data-instance-id'))!)
  await expect(target).toHaveAttribute('data-to', (await vren.getAttribute('data-instance-id'))!)
  await trigger.hover()
  await expect(vren).toHaveAttribute('data-inspected-source', '')
  await expect(page.locator('[data-kind="spell"]')).toHaveClass(/subdued/)
  await expect(page.locator('[data-kind="cause"]')).not.toHaveClass(/subdued/)
  await bolt.hover()
  await expect(vren).not.toHaveAttribute('data-inspected-source', '')
  await expect(page.locator('[data-kind="spell"]')).not.toHaveClass(/subdued/)
  await expect(page.locator('[data-kind="cause"]')).not.toHaveClass(/subdued/)
  await page.getByRole('button', { name: 'Resolve', exact: true }).click()
  const payment = page.getByRole('dialog', { name: /Pay .*Vren/ })
  await expect(payment).toBeVisible()
  for (const [width, height] of [
    [1280, 720],
    [1024, 768],
    [920, 590],
  ] as const) {
    await page.setViewportSize({ width, height })
    await expect
      .poll(async () => {
        const [creature, panel, cost] = await Promise.all([
          vren.boundingBox(),
          stack.boundingBox(),
          payment.boundingBox(),
        ])
        return !!(
          creature &&
          panel &&
          cost &&
          creature.y + creature.height <= panel.y &&
          panel.y + panel.height <= cost.y
        )
      })
      .toBe(true)
    await page.screenshot({ path: info.outputPath('ward-' + width + '.png') })
  }
  await payment.getByRole('button', { name: 'Pay {2}', exact: true }).click()
  await expect(payment).toBeHidden()
  await expect(cause).toHaveCount(0)
  await expect(trigger).toHaveCount(0)
  await expect(bolt).toHaveAccessibleName(/Resolves next/)
  await expect(target).toHaveCount(1)
})

// A block or counter can look selected while the engine receives the reply from the attacking seat.
// Only live play connects those clicks to the worker's next decisions, life totals and graveyard.
test('block a later opponent’s attack and counter their draw spell', async ({ page }, info) => {
  await startScenario(page, 'pod-defence', 42)
  const table = page.locator('[data-tabletop="pod"]')
  const attacker = table.locator('button[data-controller-seat="3"][data-card="Craw Wurm"]')
  const wall = table.locator('button[data-controller-seat="1"][data-card="Wall of Wood"]')
  const blocks = table.getByRole('heading', { name: 'Declare blockers' })
  const cast = table.locator('#hand button.possible[data-card="Counterspell"]')
  const draw = table.locator('#stack button[data-card="Divination"]')
  const pass = table
    .getByRole('button', { name: /^(?:Pass|Next|End turn|Resolve)$/ })
    .and(table.locator('button:enabled'))
  const passPriority = async () => {
    const before = await page.evaluate(() => window.__greState()?.gsId)
    await pass.click()
    await page.waitForFunction((id) => window.__greState()?.gsId !== id, before)
  }
  let blocked = false
  let countered = false
  for (let step = 0; step < 36 && !(blocked && countered); step++) {
    await expect(blocks.or(cast).or(pass).first()).toBeVisible()
    if (!blocked && (await blocks.isVisible())) {
      await expect(table.locator('[data-seat-id="3"]')).toHaveAttribute('data-active', '')
      await expect(attacker).toHaveAccessibleName(/Attacking you/i)
      await expect(attacker).toHaveAccessibleDescription(/Attacks you/i)
      await clickVisibleCard(wall)
      await expect(attacker).toHaveClass(/possible/)
      await clickVisibleCard(attacker)
      await expect(wall).toHaveAttribute(
        'data-blocking',
        (await attacker.getAttribute('data-id')) ?? '',
      )
      await page.screenshot({ path: info.outputPath('wall-blocks-seat-three.png') })
      await table.getByRole('button', { name: 'Block with 1', exact: true }).click()
      await expect(wall).toHaveCount(0)
      await expect(table.locator('button[data-player-seat="1"]')).toHaveAccessibleName(/4 life$/)
      blocked = true
    } else if (!countered && (await cast.isVisible()) && (await draw.isVisible())) {
      await expect(draw).toHaveAccessibleName(/Ghalta, Primal Hunger/)
      const zones = table.locator('[data-seat-id="3"] button.zones')
      const counts = await zones.getAttribute('aria-label')
      const library = counts?.match(/library (\d+)$/)?.[1]
      expect(library).toBeDefined()
      await clickVisibleCard(cast)
      await expect(draw).toHaveClass(/possible/)
      await page.screenshot({ path: info.outputPath('counter-seat-three.png') })
      await draw.click()
      const confirm = table.getByRole('button', { name: /^Confirm(?: \(\d+\))?$/ })
      await expect
        .poll(
          async () =>
            ((await confirm.isVisible()) && (await confirm.isEnabled())) ||
            !(await draw.evaluateAll((els) => els.some((el) => el.classList.contains('possible')))),
        )
        .toBe(true)
      if ((await confirm.isVisible()) && (await confirm.isEnabled())) {
        await confirm.click()
      }
      for (let priority = 0; priority < 4 && (await draw.isVisible()); priority++) {
        await expect
          .poll(async () => !(await draw.isVisible()) || (await pass.isVisible()))
          .toBe(true)
        if (await draw.isVisible()) {
          await passPriority()
        }
      }
      await expect(draw).toHaveCount(0)
      await expect(table.getByRole('complementary', { name: 'Recent plays' })).toContainText(
        'Divination is countered.',
      )
      await expect(zones).toHaveAccessibleName(new RegExp('library ' + library + '$'))
      await zones.click()
      await expect(
        page
          .getByRole('dialog')
          .locator('[data-zone="graveyard"]')
          .getByRole('button', { name: 'Divination' }),
      ).toBeVisible()
      countered = true
    } else {
      await passPriority()
    }
  }
  expect(blocked).toBe(true)
  expect(countered).toBe(true)
})
