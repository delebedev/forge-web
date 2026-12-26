import { resolveTo } from '../support/gre-actions'
import { startScenario } from '../support/gre-scenario'
import type { Page, TestInfo } from '@playwright/test'
import {
  authenticateShell,
  expect,
  handZone,
  promptZone,
  startPuzzleGame,
  test,
  waitForBrowserGameReady,
} from '../support/gre-test'
import { collectConsoleErrors } from '../support/gre-browser-observations'
import {
  loadAcceptanceSuite,
  runGreAcceptanceScenario,
  runGreAcceptanceSteps,
} from '../support/gre-acceptance'

test('commander returns after self-bolt and recasts from the hand-side rail with tax', async ({
  page,
  gre: _gre,
}, testInfo) => {
  await authenticateShell(page)
  const scenario = loadAcceptanceSuite('interactions-warmup').scenarios.find(
    (entry) => entry.id === 'commander-return-after-destroy',
  )!
  await runGreAcceptanceScenario(page, scenario)
  await runGreAcceptanceSteps(page, { steps: [] }, { fullControl: true })

  const commander = page
    .getByRole('region', { name: 'Cards outside your hand' })
    .getByRole('button', {
      name: 'Cast Arabella, Abandoned Doll from command zone, costs {2}{W}{R}',
      exact: true,
    })
  await expect(commander).toBeVisible()
  await expect(commander).toBeEnabled()
  await expect(commander).toHaveAccessibleDescription(/Commander tax \+2/)
  await page.mouse.move(640, 300)
  await page.screenshot({ path: testInfo.outputPath('commander-returned.png') })
  const before = await page.evaluate(() => window.__greState()!)
  const tappedBefore = before.board.you.filter((card) => card.tapped).length
  await resolveTo(
    page,
    {
      zone_contains: { side: 'ours', zone: 'battlefield', card: 'Arabella, Abandoned Doll' },
      stack_empty: true,
    },
    () => commander.click(),
  )

  await expect(commander).toHaveCount(0)
  const after = await page.evaluate(() => window.__greState()!)
  expect(after.board.you.filter((card) => card.tapped).length - tappedBefore).toBe(4)
  expect(after.diagnostics.errorCount).toBe(0)
  await page
    .getByRole('region', { name: 'Your creatures', exact: true })
    .locator('[data-card]')
    .hover()
  await page.mouse.move(640, 300)
  await page.screenshot({ path: testInfo.outputPath('commander-recast.png') })
  await testInfo.attach('commander-lifecycle', {
    body: JSON.stringify({ before, after }, null, 2),
    contentType: 'application/json',
  })
})

test("both commanders show their tax, and the opponent's returns to its plate", async ({
  page,
  gre: _gre,
}, testInfo) => {
  await authenticateShell(page)
  await startScenario(page, 'commander-both-seats')

  const rail = page.getByRole('region', { name: 'Cards outside your hand' })
  const commander = rail.locator('[data-source-zone="7"]').getByRole('button')
  await expect(commander).toHaveAccessibleDescription(/Commander tax \+2/)
  const kenrith = page.getByRole('button', {
    name: /^Opponent's commander: Kenrith, the Returned King/,
  })
  await expect(kenrith).toHaveCount(0)
  const lanes = page.getByRole('region', { name: 'Battlefield lanes' })
  const lanesBefore = await lanes.boundingBox()

  await runGreAcceptanceSteps(page, {
    id: 'commander-both-seats',
    puzzle: 'commander-both-seats',
    steps: [
      { cast: 'Doom Blade' },
      { target: { side: 'opponent', zone: 'battlefield', card: 'Kenrith, the Returned King' } },
      { resolve_stack: {} },
    ],
  })

  await expect(kenrith).toHaveAccessibleName(
    "Opponent's commander: Kenrith, the Returned King, commander tax {4}",
  )
  await expect(page.locator('[data-zone="graveyard"][data-owner="opponent"]')).toHaveAttribute(
    'data-count',
    '0',
  )
  // The battlefield keeps its geometry when the commander tile appears.
  expect(await lanes.boundingBox()).toEqual(lanesBefore)
  await kenrith.hover()
  await expect(
    page.getByRole('complementary', { name: 'Kenrith, the Returned King inspection', exact: true }),
  ).toBeVisible()
  await page.screenshot({ path: testInfo.outputPath('commanders-with-tax.png') })
  expect((await page.evaluate(() => window.__greState()!)).diagnostics.errorCount).toBe(0)
})

test('Goblin Cratermaker target selection cancels back to unchanged playable priority', async ({
  page,
}, testInfo) => {
  await page.addInitScript(() =>
    localStorage.setItem('forge:gre:priority-flag:hideCardArt', 'true'),
  )
  await authenticateShell(page)
  await startPuzzleGame(page, 'goblin-cratermaker-cancel')
  await runGreAcceptanceSteps(page, {
    id: 'goblin-cratermaker-cancel',
    puzzle: 'goblin-cratermaker-cancel',
    steps: [{ activate: 'Goblin Cratermaker' }, { modal_choice: { index: 0 } }],
  })

  const targetPrompt = page.locator('[data-prompt="targets"]')
  await expect(targetPrompt).toBeVisible()
  const cancel = targetPrompt.getByRole('button', { name: 'Cancel', exact: true })
  await expect(cancel).toBeVisible()
  await page.evaluate(() => document.fonts.ready)
  await expect
    .poll(
      () =>
        page
          .locator('img')
          .evaluateAll((images) => images.every((image) => (image as HTMLImageElement).complete)),
      { timeout: 15000 },
    )
    .toBe(true)
  await page.screenshot({
    path: testInfo.outputPath('goblin-cratermaker-cancellable-target.png'),
    fullPage: true,
    animations: 'disabled',
  })
  const before = await page.evaluate(() => window.__greState()!)
  await cancel.click()
  await expect(targetPrompt).toBeHidden({ timeout: 20_000 })
  await expect.poll(() => currentPriority(page), { timeout: 20_000 }).toBe(1)
  const after = await page.evaluate(() => window.__greState()!)

  const physicalState = (cards: typeof before.board.you) =>
    cards.map((card) => ({
      iid: card.iid,
      name: card.name,
      pt: card.pt,
      tapped: card.tapped,
    }))
  expect(physicalState(after.board.you)).toEqual(physicalState(before.board.you))
  expect(after.counts.you.graveyard).toBe(before.counts.you.graveyard)
  expect(after.stack).toEqual([])
  expect(after.actions.length).toBeGreaterThan(0)
  expect(after.diagnostics.errorCount).toBe(0)
  await page.screenshot({
    path: testInfo.outputPath('goblin-cratermaker-cancelled.png'),
    fullPage: true,
  })
})

test('GRE UI screenshot states render cleanly', async ({ page }, testInfo) => {
  test.setTimeout(90_000)
  const consoleErrors = collectConsoleErrors(page)
  await page.addInitScript(() => {
    localStorage.setItem('forge:gre:priority-flag:hideCardArt', 'true')
  })

  await authenticateShell(page)
  await page.goto('/play/game')
  await page.screenshot({ path: testInfo.outputPath('gre-pre-start.png') })

  await startScenario(page, 'burn-controls')
  await runGreAcceptanceSteps(page, { steps: [] }, { fullControl: true })
  await screenshotGreShell(page, testInfo, 'gre-ready-hand.png')

  const battlefieldBefore = await page.evaluate(() => window.__greState()!.board.you.length)
  await runGreAcceptanceSteps(page, {
    id: 'set-symbols-land',
    puzzle: '',
    steps: [{ play_land: 'Mountain' }],
  })
  await expect
    .poll(() => page.evaluate(() => window.__greState()!.board.you.length), { timeout: 10_000 })
    .toBeGreaterThan(battlefieldBefore)
  await screenshotGreShell(page, testInfo, 'gre-after-land.png')

  await expect(page.locator('[data-board]')).toHaveAttribute('data-card-art', 'off')
  const shock = handZone(page).filter({ hasText: 'Shock' }).first()
  await expect(shock).toHaveAccessibleName(/Shock/)
  await shock.focus()
  await page.keyboard.press('i')
  const inspection = page.getByRole('complementary', { name: 'Shock inspection' })
  const symbol = inspection.getByRole('img', { name: /^Set / })
  await expect(symbol).toBeVisible()
  await page.evaluate(() => document.fonts.ready)
  expect(await symbol.evaluate((element) => getComputedStyle(element).fontFamily)).toBe('Keyrune')
  const details = page.getByRole('dialog', { name: 'Card details' })
  await details.screenshot({ path: testInfo.outputPath('gre-set-symbols.png') })
  await details.getByRole('button', { name: 'Return to table' }).click()

  await expect(shock).toBeEnabled()
  await shock.press('Enter')
  await expect(promptZone(page)).toBeVisible({ timeout: 20_000 })
  await expect(
    promptZone(page).getByRole('button', { name: 'Target opponent' }).first(),
  ).toBeVisible({
    timeout: 10_000,
  })
  await screenshotGreShell(page, testInfo, 'gre-target-prompt.png')

  expect(consoleErrors).toEqual([])
})

test('handles game over after lethal burn puzzle', async ({ page }) => {
  const consoleErrors = collectConsoleErrors(page)

  await authenticateShell(page)
  await startScenario(page, 'terminal-controls')
  await runGreAcceptanceSteps(page, {
    steps: [
      { wait: { action: { type: 'cast', card: 'Lightning Bolt', zone: 'hand' } } },
      { cast: { type: 'cast', card: 'Lightning Bolt', zone: 'hand' } },
      { target: 'opponent' },
      { expect: { outcome: 'Victory' } },
    ],
  })

  await expect(page.getByText('You won by game action', { exact: true })).toBeVisible({
    timeout: 10_000,
  })
  await expect(page.getByRole('button', { name: /^(Pass|Next|End turn|Resolve)$/ })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Pass turn', exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Concede', exact: true })).toBeHidden()
  await expect(handZone(page).first()).toHaveAttribute('aria-disabled', 'true')
  await page.keyboard.press('Escape')
  const result = page.getByRole('button', { name: 'Return to result' })
  await expect(result).toBeVisible()
  await page.getByRole('button', { name: 'Game log', exact: true }).click()
  const history = page.getByRole('dialog', { name: 'Game log' })
  await expect(history).toContainText('Lightning Bolt')
  await page.keyboard.press('Escape')
  await expect(history).toBeHidden()
  await result.click()
  await page.getByRole('button', { name: 'View battlefield' }).click()
  await result.click()
  await page.getByRole('button', { name: 'Back to Play', exact: true }).click()
  await expect(page).toHaveURL(/\/play\/game$/)
  await expect(page.getByRole('region', { name: 'Battlefield', exact: true })).toHaveCount(0)
  await expect(promptZone(page)).toHaveCount(0)
  await expect(page.getByRole('group', { name: 'Actions' })).toHaveCount(0)
  expect(await page.evaluate(() => sessionStorage.getItem('forge:gre:lastMatchConfig'))).toBeNull()
  expect(consoleErrors).toEqual([])
})

test('concede shows GRE defeat outcome', async ({ page }) => {
  const consoleErrors = collectConsoleErrors(page)

  await authenticateShell(page)
  await startScenario(page, 'burn-controls')
  await page.evaluate(() => window.__greActWait('concede'))

  await expect(page.getByRole('heading', { name: 'Defeat' }).first()).toBeVisible({
    timeout: 30_000,
  })
  await expect(page.getByText('You lost by concession', { exact: true })).toBeVisible({
    timeout: 10_000,
  })
  await expect(page.getByRole('button', { name: /^(Pass|Next|End turn|Resolve)$/ })).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(page.getByRole('button', { name: 'Return to result' })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('button', { name: 'Back to Play', exact: true })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/\/play\/game$/)
  expect(await page.evaluate(() => sessionStorage.getItem('forge:gre:lastMatchConfig'))).toBeNull()
  expect(consoleErrors).toEqual([])
})

test('play again retires the old match and launches once on the same route', async ({ page }) => {
  const consoleErrors = collectConsoleErrors(page)

  await authenticateShell(page)
  await startDeckGame(page, '60 Plains', '60 Plains')
  await keepOpeningHandIfPrompt(page)
  const oldMatchId = await page.evaluate(
    () => JSON.parse(sessionStorage.getItem('forge:gre:lastMatchConfig') ?? '{}').matchId as string,
  )
  await page.evaluate(() => window.__greActWait('concede'))
  await expect(page.getByRole('dialog')).toBeVisible({ timeout: 30_000 })
  await page.getByRole('button', { name: 'Play Again' }).click()

  await expect(page).toHaveURL(/\/match\/constructed$/)
  await expect
    .poll(
      async () =>
        page.evaluate(
          () =>
            JSON.parse(sessionStorage.getItem('forge:gre:lastMatchConfig') ?? '{}')
              .matchId as string,
        ),
      { timeout: 20_000 },
    )
    .not.toBe(oldMatchId)
  await expect(handZone(page).first()).toBeVisible({ timeout: 20_000 })
  expect(consoleErrors).toEqual([])
})

async function startDeckGame(
  page: Page,
  seat1Deck: string,
  seat2Deck: string,
  gameType: 'constructed' | 'commander' = 'constructed',
): Promise<void> {
  await page.goto('/play/game')
  await page.evaluate(
    async (config) => {
      const modulePath = '/src/engine/runtime/gre-session.ts'
      const { greSession } = await import(modulePath)
      greSession.startBrowser(config)
    },
    { gameType, seat1Deck, seat2Deck },
  )
  await page.waitForURL(new RegExp(`/match/${gameType}$`), { timeout: 20_000 })
}

async function keepOpeningHandIfPrompt(page: Page): Promise<void> {
  await waitForBrowserGameReady(page)
  const keep = page.getByRole('button', { name: 'Keep hand' })
  // Some puzzle setups begin directly on a populated battlefield and never
  // publish a mulligan or hand. Any rendered card proves authoritative setup.
  await expect
    .poll(async () => (await keep.isVisible()) || (await page.locator('[data-card]').count()) > 0, {
      timeout: 20_000,
    })
    .toBe(true)
  if (await keep.isVisible()) {
    await keep.click()
  }
}

async function currentPriority(page: Page): Promise<number> {
  const text = await page.locator('[data-board]').first().getAttribute('data-priority')
  return Number(text) || 0
}

async function screenshotGreShell(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  await page
    .getByRole('region', { name: 'Tabletop' })
    .screenshot({ path: testInfo.outputPath(name) })
}
