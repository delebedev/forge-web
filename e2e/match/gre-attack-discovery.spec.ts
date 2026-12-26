import { clickVisibleCard } from '../support/gre-acceptance'
import { startScenario } from '../support/gre-scenario'
import { signIn } from '../support/sign-in'
import { expect, test } from '../support/gre-test'

test('the declare-blockers window marks the creatures that can block', async ({ page }, info) => {
  await signIn(page, 'block-discovery')
  await page.goto('/dev/puzzle/declare-blockers')
  await expect(page.getByRole('heading', { name: 'Declare blockers' })).toBeVisible({
    timeout: 240_000,
  })
  await expect(page.getByRole('button', { name: 'No blocks' })).toBeVisible()
  const blockers = page.locator(
    '[data-zone="battlefield"][data-owner="self"] [data-card="Centaur Courser"]',
  )
  await expect(blockers).toHaveCount(2)
  await expect(blockers.first()).toHaveClass(/possible/)
  await expect(blockers.last()).toHaveClass(/possible/)
  const assignments = page
    .getByRole('complementary', { name: 'Combat assignments' })
    .getByRole('paragraph')
  await expect(assignments).toHaveText('Juggernaut · Unblocked')
  const attacker = page.locator('[data-piece="attacker"][data-card="Juggernaut"]')
  await blockers.first().click()
  await attacker.click()
  await expect(assignments).toHaveText('Juggernaut · 1 blocker')
  // A card held still opens its details. dragTo checks the target while the button is down,
  // which can take that long on a slow runner, so find the target before pressing.
  const target = (await attacker.boundingBox())!
  await blockers.last().hover()
  await page.mouse.down()
  await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2)
  await page.mouse.up()
  await expect(assignments).toHaveText('Juggernaut · 2 blockers')
  await blockers.first().click()
  await expect(assignments).toHaveText('Juggernaut · 1 blocker')
  const remaining = page.locator('[data-kind="block"] [data-from]')
  await expect(remaining).toHaveCount(1)
  await expect(remaining).toHaveAttribute(
    'data-from',
    (await blockers.last().getAttribute('data-instance-id'))!,
  )
  const blockerId = await blockers.last().getAttribute('data-instance-id')
  const attackerId = await attacker.getAttribute('data-instance-id')
  await page.getByRole('button', { name: 'Block with 1', exact: true }).click()
  await expect(page.locator(`[data-damage-recipient="${blockerId}"]`)).toHaveText('−5')
  await expect(page.locator(`[data-damage-recipient="${attackerId}"]`)).toHaveText('−3')
  await page.screenshot({ path: info.outputPath('blocked-hit.png') })
  await expect(attacker).toHaveCount(0)
  await expect(blockers).toHaveCount(1)
  await expect(page.locator('#human-life')).toHaveText('3')
})

test('group a token attack, clear it and commit just one creature', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await startScenario(page, 'token-combat')
  const tokens = page.locator('#blockers [data-card="Goblin Token"]')
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  await clickVisibleCard(page.locator('#hand [data-card="Dragon Fodder"]'))
  await expect(tokens).toHaveAttribute('data-pile-count', '2')
  await page.getByRole('button', { name: /^Split tokens/ }).click()
  await expect(tokens).toHaveCount(2)
  await page.getByRole('button', { name: /^Group tokens/ }).click()
  await expect(tokens).toHaveCount(1)
  await clickVisibleCard(page.locator(`#hand [data-card="Healer's Hawk"]`))
  const hawk = page.locator(`#blockers [data-card="Healer's Hawk"]`)
  await expect(hawk).toHaveAccessibleName(/summoning sickness/)
  await expect(hawk).toHaveAttribute('data-flying', '')
  await button('Next').click()
  await expect(button('No attacks')).toBeVisible()
  await expect(tokens).toHaveCount(2)
  await expect(hawk).not.toHaveClass(/possible/)
  await page.getByRole('button', { name: /^Group tokens/ }).click()
  await expect(tokens).toHaveAttribute('data-pile-count', '2')
  await clickVisibleCard(tokens)
  await expect(button('Attack with 2')).toBeEnabled()
  await expect(page.locator('#blockers .attacking')).toHaveCount(2)
  await button('Cancel attacks').click()
  await expect(button('No attacks')).toBeEnabled()
  await expect(tokens).toHaveAttribute('data-pile-count', '2')
  await button('All attack').click()
  await expect(button('Attack with 5')).toBeEnabled()
  await expect(hawk).not.toHaveClass(/attacking/)
  await button('Cancel attacks').click()
  await page.getByRole('button', { name: /^Split tokens/ }).click()
  await clickVisibleCard(tokens.last())
  await expect(button('Attack with 1')).toBeEnabled()
  const chosen = await tokens.last().getAttribute('data-instance-id')
  const flight = page.locator('canvas[data-combat]')
  // Record each short flight at its first frame, before the life change.
  await page.evaluate(() => {
    const hits: string[] = []
    new MutationObserver((records) => {
      for (const record of records) {
        const id = (record.target as HTMLElement).dataset['combat']
        if (id) {
          hits.push(id + '@' + document.querySelector('#enemy-life')?.textContent)
          document.body.dataset['observedHits'] = hits.join(',')
        }
      }
    }).observe(document.body, { attributes: true, subtree: true, attributeFilter: ['data-combat'] })
  })
  await button('Attack with 1').click()
  await expect(page.locator('body')).toHaveAttribute('data-observed-hits', chosen + '@20')
  await expect(page.locator('#enemy-life')).toHaveText('18')
  await expect(flight).toHaveCount(0)
  await expect(button('No attacks')).toHaveCount(0)
  await expect(page.getByRole('heading', { name: 'Declare attackers' })).toHaveCount(0)
  const recap = button('Replay combat')
  await recap.click()
  await expect(page.locator('body')).toHaveAttribute(
    'data-observed-hits',
    chosen + '@20,' + chosen + '@20',
  )
  await expect(page.locator('#enemy-life')).toHaveText('18')
  await expect(recap).toBeVisible()
  await recap.click()
  await expect(button('Stop replay')).toBeVisible()
  expect(
    await page.evaluate(() => {
      const surface = document.querySelector('.tabletop-surface')!
      if (!surface.hasAttribute('data-replay')) {
        throw new Error('Combat replay ended before Escape')
      }
      document.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
      )
      return surface.hasAttribute('data-replay')
    }),
  ).toBe(false)
  await expect(recap).toBeVisible()
  await expect(page.locator('#enemy-life')).toHaveText('18')
})

test('targeting separates tokens and leaves a complete pair editable', async ({ page }) => {
  await startScenario(page, 'token-combat')
  const tokens = page.locator('#blockers [data-card="Goblin Token"]')
  const drake = page.locator('#blockers [data-card="Wind Drake"]')
  const bear = page.locator('#attackers [data-card="Grizzly Bears"]')
  await clickVisibleCard(page.locator('#hand [data-card="Dragon Fodder"]'))
  await expect(tokens).toHaveAttribute('data-pile-count', '2')
  await clickVisibleCard(page.locator('#hand [data-card="Swelter"]'))
  await expect(tokens).toHaveCount(2)
  const survivor = (await tokens.last().getAttribute('data-instance-id'))!
  await clickVisibleCard(tokens.first())
  await expect(page.locator('#hint')).toContainText('1 of 2')
  await clickVisibleCard(drake)
  const confirm = page.getByRole('button', { name: 'Confirm (2)', exact: true })
  await expect(confirm).toBeEnabled()
  await expect(page.locator('[data-kind="draft"]')).toHaveCount(2)
  await clickVisibleCard(drake)
  await expect(page.locator('[data-kind="draft"]')).toHaveCount(1)
  await clickVisibleCard(bear)
  await confirm.click()
  await expect(bear).toHaveCount(0)
  await expect(tokens).toHaveCount(1)
  await expect(tokens).toHaveAttribute('data-instance-id', survivor)
  await expect(drake).toBeVisible()
  await expect(page.locator('[data-kind="draft"]')).toHaveCount(0)
})

// The result leaves the real match mounted. Its render must not interrupt the
// clip before the game-ending damage is replayed.
test('the final attack can be replayed from the result', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await startScenario(page, 'lethal-combat-replay')
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const toCombat = button('Next')
  const attacker = page.locator('#blockers [data-card="Charging Monstrosaur"]')
  await expect(toCombat.or(button('No attacks'))).toBeVisible()
  if (await toCombat.isVisible()) {
    await toCombat.click()
  }
  await clickVisibleCard(attacker)
  await button('Attack with 1').click()
  await button('View battlefield').click()
  await expect(page.locator('#enemy-life')).toHaveText('0')
  const recap = button('Replay combat')
  const surface = page.locator('.tabletop-surface')
  await expect(surface.locator('canvas[data-combat]')).toHaveCount(0)
  await surface.evaluate((table: HTMLElement) => {
    const life = table.querySelector('#enemy-life')!
    const totals: string[] = []
    const observer = new MutationObserver((changes) => {
      if (!table.hasAttribute('data-replay')) {
        return
      }
      if (changes.some((change) => change.attributeName === 'data-combat')) {
        table.dataset['replayCombatObserved'] = 'true'
      }
      const total = life.getAttribute('data-life')
      if (total && total !== totals.at(-1)) {
        totals.push(total)
        table.dataset['replayLifeSequence'] = totals.join(',')
      }
      if (total === '0' && table.dataset['replayCombatObserved']) {
        observer.disconnect()
      }
    })
    observer.observe(table, { subtree: true, attributeFilter: ['data-combat', 'data-life'] })
  })
  await recap.click()
  await expect(surface).toHaveAttribute('data-replay-combat-observed', 'true')
  await expect(surface).toHaveAttribute('data-replay-life-sequence', '5,0')
  await expect(page.locator('#enemy-life')).toHaveText('0')
  await expect(recap).toBeVisible()
  await button('Return to result').click()
  await expect(button('View battlefield')).toBeVisible()
})
