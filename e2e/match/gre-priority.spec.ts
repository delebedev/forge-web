import { activateAbility, castSpell, resolveTo } from '../support/gre-actions'
import type { Page, TestInfo } from '@playwright/test'
import {
  authenticateShell,
  expect,
  handZone,
  openGameLog,
  promptZone,
  startPuzzleGame,
} from '../support/gre-test'
import { test, recordDemos, readyForVideo } from '../support/demo-test'
import { startScenario } from '../support/gre-scenario'
import { cast, loadAcceptanceSuite, runGreAcceptanceSteps } from '../support/gre-acceptance'

test('Venture completes Lost Mine and enters it again', async ({ page }, info) => {
  test.setTimeout(180_000)
  await authenticateShell(page)
  await startPuzzleGame(page, 'venture-lost-mine')
  readyForVideo.add(page)
  const scenario = loadAcceptanceSuite('venture').scenarios.find(
    (entry) => entry.id === 'lost-mine-cycle',
  )
  expect(scenario).toBeDefined()
  await runGreAcceptanceSteps(page, { steps: scenario!.steps.slice(0, 7) })
  const dungeon = page.getByRole('button', { name: /Your dungeon: Lost Mine of Phandelver/ })
  await expect(dungeon).toBeVisible()
  const dungeonArt = dungeon.getByRole('img', { name: 'Lost Mine of Phandelver' })
  await expect(dungeonArt).toHaveAttribute('src', /cards\.scryfall\.io\/art_crop\//)
  if (recordDemos) {
    await expect
      .poll(() => dungeonArt.evaluate((image: HTMLImageElement) => image.naturalWidth))
      .toBeGreaterThan(0)
  }
  await dungeon.hover()
  const fullDungeon = page
    .getByRole('complementary', {
      name: 'Lost Mine of Phandelver inspection',
    })
    .getByRole('img', { name: 'Lost Mine of Phandelver' })
  await expect(fullDungeon).toHaveAttribute('src', /cards\.scryfall\.io\/normal\//)
  if (recordDemos) {
    await expect
      .poll(() => fullDungeon.evaluate((image: HTMLImageElement) => image.naturalWidth))
      .toBeGreaterThan(0)
    await page.waitForTimeout(1500)
  }
  await dungeon.click()
  await page.mouse.move(500, 300)
  await expect(
    page.getByRole('dialog').getByRole('img', { name: 'Lost Mine of Phandelver' }),
  ).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dungeon).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(fullDungeon).not.toBeVisible()
  await runGreAcceptanceSteps(page, { steps: scenario!.steps.slice(7) })
  await expect(dungeon).toBeVisible()
  await expect(page.getByText('Completed: Lost Mine of Phandelver', { exact: true })).toBeVisible()
  await page.screenshot({ path: info.outputPath('venture-reentry.png') })
})

test('hybrid casting cancels back to unchanged playable priority', async ({ page }, info) => {
  await authenticateShell(page)
  await startPuzzleGame(page, 'hybrid-mana-temur-tawnyback')
  await page.getByRole('button', { name: 'Board options', exact: true }).click()
  await page.getByRole('checkbox', { name: 'Hide card art', exact: true }).check()
  await page.keyboard.press('Escape')
  await expect(page.locator('[data-board]')).toHaveAttribute('data-card-art', 'off')
  await expect(handZone(page).filter({ hasText: 'Temur Tawnyback' })).toBeVisible()
  await expect
    .poll(async () => (await page.evaluate(() => window.__greState()!)).board.you.length)
    .toBe(4)
  readyForVideo.add(page)
  const before = await page.evaluate(() => window.__greState()!)
  await handZone(page).filter({ hasText: 'Temur Tawnyback' }).click()
  const casting = page.locator('[data-prompt="castingOptions"]')
  await expect(casting.getByRole('button', { name: 'Cancel', exact: true })).toBeVisible()
  await page.screenshot({ path: info.outputPath('casting-cancellable.png') })
  await casting.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(casting).toHaveCount(0)
  await expect(handZone(page).filter({ hasText: 'Temur Tawnyback' })).toBeVisible()
  await expect
    .poll(async () => (await page.evaluate(() => window.__greState()!)).actions.length)
    .toBeGreaterThan(0)
  const after = await page.evaluate(() => window.__greState()!)
  expect(
    after.board.you.map((card) => ({ iid: card.iid, name: card.name, tapped: card.tapped })),
  ).toEqual(
    before.board.you.map((card) => ({ iid: card.iid, name: card.name, tapped: card.tapped })),
  )
  expect(after.counts.you.graveyard).toBe(before.counts.you.graveyard)
  expect(after.stack).toEqual([])
  expect(after.diagnostics.errorCount).toBe(0)
  await page.screenshot({ path: info.outputPath('casting-cancelled.png') })
  if (recordDemos) {
    await page.waitForTimeout(1000)
  }
})

test('Eldrazi Confluence repeats its token mode three times', async ({ page }, info) => {
  await authenticateShell(page)
  await startPuzzleGame(page, 'eldrazi-confluence-repeat')
  await page.getByRole('button', { name: 'Board options', exact: true }).click()
  await page.getByRole('checkbox', { name: 'Hide card art', exact: true }).check()
  await page.keyboard.press('Escape')
  await expect(page.locator('[data-board]')).toHaveAttribute('data-card-art', 'off')
  readyForVideo.add(page)
  if (recordDemos) {
    await page.waitForTimeout(1000)
  }
  await handZone(page).filter({ hasText: 'Eldrazi Confluence' }).click()
  const add = promptZone(page).getByRole('button', {
    name: /^Create a 1\/1 colorless Eldrazi Scion/,
  })
  const mode = promptZone(page)
    .getByRole('group', { name: /^mode / })
    .filter({ has: page.getByRole('button', { name: /Decrease mode/ }) })
  await add.click()
  await expect(promptZone(page).getByRole('button', { name: 'Submit modes (1)' })).toBeVisible()
  if (recordDemos) {
    await page.waitForTimeout(1000)
  }
  await add.click()
  await expect(promptZone(page).getByRole('button', { name: 'Submit modes (2)' })).toBeVisible()
  if (recordDemos) {
    await page.waitForTimeout(1000)
  }
  await add.click()
  await expect(promptZone(page).getByRole('button', { name: 'Submit modes (3)' })).toBeVisible()
  await expect(add).toBeDisabled()
  const remove = mode.getByRole('button', { name: /Decrease mode/ }).and(page.locator(':enabled'))
  await remove.click()
  await expect(promptZone(page).getByRole('button', { name: 'Submit modes (2)' })).toBeVisible()
  await add.click()
  if (recordDemos) {
    await page.waitForTimeout(1000)
  }
  await promptZone(page).getByRole('button', { name: 'Submit modes (3)', exact: true }).click()
  // Three identical Scion tokens share one pile that counts them.
  const scions = page.locator(
    '[data-zone="battlefield"][data-owner="self"] [data-card="Eldrazi Scion Token"]',
  )
  await expect(scions).toHaveCount(1)
  await expect(scions).toHaveAttribute('data-pile-count', '3')
  await handZone(page).filter({ hasText: 'Forest' }).click()
  await expect(
    page.locator('[data-zone="battlefield"][data-owner="self"] [data-card="Forest"]'),
  ).toHaveCount(1)
  expect((await page.evaluate(() => window.__greState()!)).diagnostics.errorCount).toBe(0)
  await page.screenshot({ path: info.outputPath('result.png') })
  if (recordDemos) {
    await page.waitForTimeout(1500)
  }
})

// These journeys deliberately use visible controls and never a pass-until helper.
test.describe('priority flow demos', () => {
  async function openFlow(page: Page, puzzle: string) {
    await authenticateShell(page)
    await startPuzzleGame(page, puzzle)
    await readyFlow(page)
  }

  /** Wait for the match controls and, when recording, start the demo video. */
  async function readyFlow(page: Page) {
    await expect(page.getByRole('button', { name: 'Full control', exact: true })).toBeVisible()
    if (recordDemos) {
      await expect
        .poll(() =>
          handZone(page)
            .locator('img')
            .evaluateAll(
              (images) =>
                images.length > 0 &&
                images.every(
                  (image) =>
                    image instanceof HTMLImageElement && image.complete && image.naturalWidth > 0,
                ),
            ),
        )
        .toBe(true)
      readyForVideo.add(page)
      await page.waitForTimeout(1_500)
    }
  }

  async function castBear(page: Page) {
    await handZone(page).filter({ hasText: 'Runeclaw Bear' }).click()
  }

  async function finishFrame(page: Page, info: TestInfo) {
    await page.mouse.move(30, 300)
    if (recordDemos) {
      await page.waitForTimeout(1_500)
    }
    await page.screenshot({ path: info.outputPath('result.png') })
    const state = await page.evaluate(() => window.__greState()!)
    expect(state.diagnostics.errorCount).toBe(0)
    await info.attach('result', {
      body: JSON.stringify(state, null, 2),
      contentType: 'application/json',
    })
  }

  test('full control holds own spell and Resolve all drains a two-spell stack', async ({
    page,
  }, info) => {
    await openFlow(page, 'priority-flow-self-response')
    await page.getByRole('button', { name: 'Full control', exact: true }).click()
    await expect(page.getByRole('button', { name: 'Full control · On' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    await castBear(page)
    await expect
      .poll(async () => (await page.evaluate(() => window.__greState()!)).stack.length)
      .toBe(1)
    if (recordDemos) {
      await page.waitForTimeout(1_500)
    }
    await handZone(page).filter({ hasText: 'Shock' }).click()
    await promptZone(page).getByRole('button', { name: 'Target opponent', exact: true }).click()
    await expect
      .poll(async () => (await page.evaluate(() => window.__greState()!)).stack.length)
      .toBe(2)
    if (recordDemos) {
      await page.waitForTimeout(1_500)
    }
    await page.getByRole('button', { name: 'Resolve all', exact: true }).click()
    await expect
      .poll(
        async () => {
          const s = await page.evaluate(() => window.__greState()!)
          return (
            s.stack.length === 0 &&
            s.life.opp === 18 &&
            s.board.you.some((c) => c.name === 'Runeclaw Bear')
          )
        },
        { timeout: 20_000 },
      )
      .toBe(true)
    await expect(page.getByRole('button', { name: 'Full control · On' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    await page.getByRole('button', { name: 'Full control · On' }).click()
    await expect(page.getByRole('button', { name: 'Full control', exact: true })).toHaveAttribute(
      'aria-pressed',
      'false',
    )
    await finishFrame(page, info)
  })

  test('a rail stop pauses at every occurrence until it is cleared', async ({ page }, info) => {
    test.setTimeout(240_000)
    await authenticateShell(page)
    await startScenario(page, 'lasting-phase-stops')
    await readyFlow(page)
    const ownUpkeep = page.getByRole('button', { name: 'Your Upkeep stop', exact: true })
    // The engine's default stops show as set.
    await page.getByTitle('Set stops in Ending', { exact: true }).click()
    await expect(
      page.getByRole('button', { name: 'Opponent End step stop', exact: true }),
    ).toHaveAttribute('aria-pressed', 'true')
    await page.getByTitle('Set stops in Ending', { exact: true }).click()
    await page.getByTitle('Set stops in Beginning', { exact: true }).click()
    await ownUpkeep.click()
    await expect(ownUpkeep).toHaveAttribute('aria-pressed', 'true')
    await page.getByTitle('Set stops in Beginning', { exact: true }).click()

    /** Pass until the next own turn's upkeep or main phase gives us priority. */
    async function passToNextOwnTurn(): Promise<string> {
      const from = (await page.evaluate(() => window.__greState()!)).turn
      for (let passes = 0; passes < 40; passes++) {
        await expect
          .poll(
            async () => {
              const s = await page.evaluate(() => window.__greState()!)
              return Boolean(s.horizon && !s.presentationLagging && s.prioritySeat === s.viewerSeat)
            },
            { timeout: 30_000 },
          )
          .toBe(true)
        const s = await page.evaluate(() => window.__greState()!)
        if (s.activeSeat === s.viewerSeat && s.turn > from) {
          if (s.step === 'Upkeep' || s.phase === 'Main1') {
            return s.step === 'Upkeep' ? 'Upkeep' : 'Main1'
          }
        }
        const respId = s.horizon!.respId
        await page.getByRole('button', { name: /^(?:Pass|Next|End turn)$/ }).click()
        await expect
          .poll(async () => (await page.evaluate(() => window.__greState()!)).horizon?.respId, {
            timeout: 30_000,
          })
          .not.toBe(respId)
      }
      throw new Error('No own turn reached within 40 passes')
    }

    for (const _turn of [1, 2]) {
      expect(await passToNextOwnTurn()).toBe('Upkeep')
      await page.getByTitle('Set stops in Beginning', { exact: true }).click()
      await expect(ownUpkeep).toHaveAttribute('aria-pressed', 'true')
      await page.getByTitle('Set stops in Beginning', { exact: true }).click()
    }
    await page.getByTitle('Set stops in Beginning', { exact: true }).click()
    await ownUpkeep.click()
    await expect(ownUpkeep).toHaveAttribute('aria-pressed', 'false')
    await page.getByTitle('Set stops in Beginning', { exact: true }).click()
    expect(await passToNextOwnTurn()).toBe('Main1')
    await finishFrame(page, info)
  })

  test('full control survives an interrupted turn yield', async ({ page }, info) => {
    await openFlow(page, 'priority-flow-opponent-response')
    await page.getByRole('button', { name: 'Full control', exact: true }).click()
    await expect(page.getByRole('button', { name: 'Full control · On' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    await page.getByRole('button', { name: 'Pass turn', exact: true }).click()
    await expect
      .poll(
        async () => {
          const state = await page.evaluate(() => window.__greState()!)
          return (
            state.stack.length === 1 &&
            state.hand.some((card) => card.name === 'Cancel' && card.play === 'spell')
          )
        },
        { timeout: 20_000 },
      )
      .toBe(true)
    await expect(page.getByRole('button', { name: 'Full control · On' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    await page.getByRole('button', { name: 'Full control · On' }).click()
    await expect(page.getByRole('button', { name: 'Full control', exact: true })).toHaveAttribute(
      'aria-pressed',
      'false',
    )
    await finishFrame(page, info)
  })
})

test('Kaito phases out through the opponent turn and returns able to create a Ninja', async ({
  page,
}, info) => {
  test.setTimeout(180_000)
  await authenticateShell(page)
  await startPuzzleGame(page, 'phasing-kaito-cycle')
  await page.getByRole('button', { name: 'Board options', exact: true }).click()
  await page.getByRole('checkbox', { name: 'Hide card art', exact: true }).check()
  await page.keyboard.press('Escape')
  await expect(page.locator('[data-board]')).toHaveAttribute('data-card-art', 'off')
  readyForVideo.add(page)
  const kaito = page.locator(
    '[data-zone="battlefield"][data-owner="self"] [data-card="Kaito Shizuki"]',
  )
  await handZone(page).filter({ hasText: 'Kaito Shizuki' }).click()
  await expect(kaito).toBeVisible()
  const identity = await kaito.getAttribute('data-instance-id')
  await page.mouse.move(30, 300)
  await page.waitForTimeout(recordDemos ? 1_500 : 100)
  await page.screenshot({ path: info.outputPath('cast.png') })

  await page.getByRole('button', { name: 'Pass turn', exact: true }).click()
  // The first opponent-turn pause depends on the engine's default stops.
  await expect
    .poll(async () => {
      const state = await page.evaluate(() => window.__greState()!)
      return Boolean(
        state.activeSeat !== state.viewerSeat &&
        state.prioritySeat === state.viewerSeat &&
        state.horizon &&
        !state.presentationLagging,
      )
    })
    .toBe(true)
  await expect(kaito).toBeVisible()
  await expect(kaito).toHaveAttribute('data-phased-out', 'true')
  await expect(kaito).toHaveAttribute('data-instance-id', identity!)
  await expect(kaito).toHaveAccessibleName(/phased out/i)
  await expect(kaito).toHaveAttribute('data-counter-count', '3')
  await kaito.hover()
  const inspection = page.getByRole('complementary', { name: 'Kaito Shizuki inspection' })
  await expect(inspection).toBeVisible()
  const sentBefore = await page.evaluate(
    () => window.__greState()!.diagnostics.traffic.sentMessages,
  )
  await kaito.click()
  await expect(
    page.getByRole('dialog').getByRole('complementary', { name: 'Kaito Shizuki inspection' }),
  ).toBeVisible()
  await page.keyboard.press('Escape')
  await kaito.press('Tab')
  await kaito.focus()
  await expect(kaito).toBeFocused()
  await expect(kaito).toHaveCSS('outline-style', 'solid')
  await expect(kaito).toHaveCSS('outline-width', '2px')
  await expect(kaito).toHaveCSS('outline-offset', '4px')
  await expect(inspection).toBeVisible()
  await kaito.press('Enter')
  await expect(
    page.getByRole('dialog').getByRole('complementary', { name: 'Kaito Shizuki inspection' }),
  ).toBeVisible()
  await page.keyboard.press('Escape')
  expect(await page.evaluate(() => window.__greState()!.diagnostics.traffic.sentMessages)).toBe(
    sentBefore,
  )
  await expect(
    page.getByRole('heading', { name: 'Choose an action for Kaito Shizuki' }),
  ).toHaveCount(0)
  await kaito.press('Tab')
  await page.mouse.move(30, 300)
  await page.waitForTimeout(recordDemos ? 2_000 : 100)
  await page.screenshot({ path: info.outputPath('phased-out.png') })

  await page.getByTitle('Set stops in Beginning', { exact: true }).click()
  await page.getByRole('button', { name: 'Your Upkeep stop', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Your Upkeep stop', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await page.getByTitle('Set stops in Beginning', { exact: true }).click()
  await runGreAcceptanceSteps(page, {
    steps: [{ pass_until: { annotation_seen: 'PhasedIn', max_passes: 40 } }],
  })
  await expect
    .poll(async () => {
      const state = await page.evaluate(() => window.__greState()!)
      return state.activeSeat === state.viewerSeat && state.step === 'Upkeep'
    })
    .toBe(true)
  await expect(kaito).toHaveAttribute('data-instance-id', identity!)
  await expect(kaito).not.toHaveAttribute('data-phased-out', 'true')
  await expect(kaito).not.toHaveAccessibleName(/phased out/i)
  await expect(kaito).toHaveAttribute('data-counter-count', '3')
  await page.mouse.move(30, 300)
  await page.waitForTimeout(recordDemos ? 1_500 : 100)
  await page.screenshot({ path: info.outputPath('phased-in.png') })
  await runGreAcceptanceSteps(page, {
    steps: [
      { pass_until: { action: { type: 'activate', card: 'Kaito Shizuki' }, max_passes: 12 } },
    ],
  })
  await activateAbility(page, {
    card: 'Kaito Shizuki',
    ability_index: 1,
    until: { zone_contains: { side: 'ours', zone: 'battlefield', card: 'Ninja Token' } },
  })
  await expect(kaito).toHaveAttribute('data-instance-id', identity!)
  await expect(
    page.locator('[data-zone="battlefield"][data-owner="self"] [data-card="Ninja Token"]'),
  ).toBeVisible()
  await page.mouse.move(30, 300)
  await page.waitForTimeout(recordDemos ? 2_000 : 100)
  await page.screenshot({ path: info.outputPath('ninja.png') })
  const state = await page.evaluate(() => window.__greState()!)
  expect(state.diagnostics.errorCount).toBe(0)
  await info.attach('result', {
    body: JSON.stringify(state, null, 2),
    contentType: 'application/json',
  })
})

test('required graveyard cost cancels and can be completed on retry', async ({ page }, info) => {
  await authenticateShell(page)
  await startPuzzleGame(page, 'cobbled-lancer-exile-cost')
  await page.getByRole('button', { name: 'Board options', exact: true }).click()
  await page.getByRole('checkbox', { name: 'Hide card art', exact: true }).check()
  await page.keyboard.press('Escape')
  await expect(handZone(page).filter({ hasText: 'Cobbled Lancer' })).toBeVisible()
  await expect
    .poll(async () => (await page.evaluate(() => window.__greState()!)).board.you.length)
    .toBe(1)
  const before = await page.evaluate(() => window.__greState()!)
  readyForVideo.add(page)
  await handZone(page).filter({ hasText: 'Cobbled Lancer' }).click()
  const selection = page.locator('[data-prompt="selectN"]')
  await expect(selection).toBeVisible()
  await expect(selection.getByRole('button', { name: 'Pay cost', exact: true })).toBeDisabled()
  await page.screenshot({ path: info.outputPath('selection-required-cost.png') })
  await selection.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(selection).toHaveCount(0)
  await expect(handZone(page).filter({ hasText: 'Cobbled Lancer' })).toBeVisible()
  await expect
    .poll(async () => (await page.evaluate(() => window.__greState()!)).actions.length)
    .toBeGreaterThan(0)
  const after = await page.evaluate(() => window.__greState()!)
  expect(after.board.you.map((card) => ({ iid: card.iid, tapped: card.tapped }))).toEqual(
    before.board.you.map((card) => ({ iid: card.iid, tapped: card.tapped })),
  )
  expect(after.counts.you.graveyard).toBe(before.counts.you.graveyard)
  expect(after.counts.you.exile).toBe(before.counts.you.exile)
  expect(after.stack).toEqual([])
  await page.screenshot({ path: info.outputPath('selection-cancelled.png') })
  if (recordDemos) {
    await page.waitForTimeout(1000)
  }
  await handZone(page).filter({ hasText: 'Cobbled Lancer' }).click()
  await selection.getByRole('button', { name: /^Grizzly Bears/ }).click()
  await selection.getByRole('button', { name: 'Pay cost', exact: true }).click()
  const victory = page.getByRole('heading', { name: 'Victory', exact: true })
  await expect(victory).toHaveCount(1)
  await expect(victory).toBeVisible()
  await expect(page.locator('[data-prompt]')).toHaveCount(0)
  await expect(page.getByRole('button', { name: /^(Pass|Next|End turn|Resolve)$/ })).toHaveCount(0)
  const completed = await page.evaluate(() => window.__greState()!)
  expect(completed.gameOver).toBe(true)
  expect(completed.outcome?.title).toBe('Victory')
  expect(completed.counts.you.exile).toBe(1)
  expect(completed.diagnostics.errorCount).toBe(0)
  await page.screenshot({ path: info.outputPath('selection-paid.png') })
  if (recordDemos) {
    await page.waitForTimeout(1000)
  }
})

test(`game log explains a visible burn spell`, async ({ page }, info) => {
  test.setTimeout(120_000)
  await authenticateShell(page, 'game-log-proof')
  await startScenario(page, 'burn-controls')
  await page.getByRole('button', { name: 'Board options', exact: true }).click()
  await page.getByRole('checkbox', { name: 'Hide card art', exact: true }).check()
  await page.keyboard.press('Escape')
  await expect(page.locator('[data-board]')).toHaveAttribute('data-card-art', 'off')
  readyForVideo.add(page)
  await castSpell(page, { card: 'Shock', target: 'opponent', until: { opponent_life: 18 } })
  const log = await openGameLog(page)
  await expect(log).toContainText('You cast Shock.')
  await expect(log).toContainText('2 damage to opponent.')
  await expect(log).toContainText('Opponent loses 2 life (20 → 18).')
  await expect(log).toContainText('Shock resolves.')
  await page.screenshot({ path: info.outputPath('game-log.png'), scale: 'css' })
  if (recordDemos) {
    await page.waitForTimeout(2500)
  }
  await page.keyboard.press('Escape')
  await expect(log).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Game log', exact: true })).toBeFocused()
})

test('phyrexian casting offers mixed life and mana payment', async ({ page }, info) => {
  test.setTimeout(90000)
  await authenticateShell(page, 'synthetic-payment')
  await startScenario(page, 'phyrexian-mana-krrik')
  await page.getByRole('button', { name: 'Board options', exact: true }).click()
  await page.getByRole('checkbox', { name: 'Hide card art', exact: true }).check()
  await page.keyboard.press('Escape')
  await expect(page.locator('[data-board]')).toHaveAttribute('data-card-art', 'off')
  const card = handZone(page).filter({ hasText: "K'rrik, Son of Yawgmoth" })
  await expect(card).toBeVisible({ timeout: 60000 })
  readyForVideo.add(page)
  await card.click()
  const groups = page.locator('[data-prompt="castingOptions"] [data-mana-choice]')
  await expect(groups).toHaveCount(3)
  await groups.nth(0).getByRole('button', { name: 'Pay 2 life', exact: true }).click()
  await groups.nth(1).getByRole('button', { name: 'Black', exact: true }).click()
  await groups.nth(2).getByRole('button', { name: 'Pay 2 life', exact: true }).click()
  await page.screenshot({ path: info.outputPath('life-and-mana-choices.png') })
  await resolveTo(
    page,
    {
      all: [
        { zone_contains: { side: 'ours', zone: 'battlefield', card: "K'rrik, Son of Yawgmoth" } },
        { stack_empty: true },
      ],
    },
    () => page.getByRole('button', { name: 'Submit mana choices', exact: true }).click(),
  )
  await expect(page.locator('[data-player="self"] [data-life]')).toHaveText('16')
  await expect
    .poll(
      async () =>
        (await page.evaluate(() => window.__greState()!)).board.you.filter(
          (card) => card.name === 'Swamp' && card.tapped,
        ).length,
    )
    .toBe(5)
  await page.screenshot({ path: info.outputPath('mixed-payment-result.png') })
  if (recordDemos) {
    await page.waitForTimeout(1200)
  }
})

for (const choice of [
  { kicker: true, symbols: 2, life: '16', stats: '5/3', tapped: 3 },
  { kicker: false, symbols: 1, life: '18', stats: '3/1', tapped: 1 },
]) {
  test(`black kicker ${choice.kicker ? 'acceptance' : 'decline'} offers the complete life payment`, async ({
    page,
  }, info) => {
    test.setTimeout(90000)
    await authenticateShell(page, 'synthetic-kicker-payment')
    await startPuzzleGame(page, 'phyrexian-mana-kicker')
    await page.getByRole('button', { name: 'Board options', exact: true }).click()
    await page.getByRole('checkbox', { name: 'Hide card art', exact: true }).check()
    await page.keyboard.press('Escape')
    await expect(page.locator('[data-board]')).toHaveAttribute('data-card-art', 'off')
    const card = handZone(page).filter({ hasText: 'Skyclave Shade' })
    await expect(card).toBeVisible({ timeout: 60000 })
    readyForVideo.add(page)
    await card.click()
    const casting = page.locator('[data-prompt="castingOptions"]')
    const kicker = casting.locator('[data-option-type="3"]')
    await expect(kicker).toBeVisible()
    const plain = casting.getByRole('button', {
      name: 'Cast without an additional cost',
      exact: true,
    })
    await expect(plain).toBeInViewport({ ratio: 0.99 })
    await expect(kicker).toBeInViewport({ ratio: 0.99 })
    await expect(casting.locator('[data-mana-choice]')).toHaveCount(0)
    await (choice.kicker ? kicker : plain).click()
    const groups = casting.locator('[data-mana-choice]')
    await expect(groups).toHaveCount(choice.symbols)
    for (let symbol = 0; symbol < choice.symbols; symbol++) {
      await groups.nth(symbol).getByRole('button', { name: 'Pay 2 life', exact: true }).click()
    }
    await page.screenshot({ path: info.outputPath('complete-cost-choices.png') })
    await resolveTo(
      page,
      {
        all: [
          { zone_contains: { side: 'ours', zone: 'battlefield', card: 'Skyclave Shade' } },
          { stack_empty: true },
          { prompt: 'DeclareAttackersReq' },
        ],
      },
      () => casting.getByRole('button', { name: 'Submit mana choices', exact: true }).click(),
    )
    await expect(page.locator('[data-player="self"] [data-life]')).toHaveText(choice.life)
    await expect(
      page.locator(
        '[data-zone="battlefield"][data-owner="self"] [data-card="Skyclave Shade"] [data-pt]',
      ),
    ).toHaveText(choice.stats)
    await expect
      .poll(
        async () =>
          (await page.evaluate(() => window.__greState()!)).board.you.filter(
            (card) => card.name === 'Mountain' && card.tapped,
          ).length,
      )
      .toBe(choice.tapped)
    await page.screenshot({ path: info.outputPath('kicker-payment-result.png') })
    if (recordDemos) {
      await page.waitForTimeout(1200)
    }
  })
}

test(`declining cascade's free cast passes once and leaves the spell on the stack`, async ({
  page,
}) => {
  test.setTimeout(120_000)
  await authenticateShell(page, 'cascade-decline-proof')
  await page.setViewportSize({ width: 1280, height: 720 })
  await startScenario(page, 'stack-cascade-bloodbraid')
  await page.getByRole('button', { name: 'Full control', exact: true }).click()
  await cast(page, { type: 'cast', card: 'Bloodbraid Elf' })
  const entries = page
    .getByRole('complementary', { name: 'Stack', exact: true })
    .getByRole('button')
  await expect(entries).toHaveCount(2)
  const ability = entries.first().locator('[data-stack-face="ability"]')
  const spell = entries.nth(1).locator('[data-stack-face="spell"]')
  await expect(ability).toBeVisible()
  await expect(ability).toContainText('Cascade')
  await expect(ability).not.toContainText('Haste')
  await expect(ability.locator('[aria-label="{2}{R}{G}"]')).toHaveCount(0)
  await expect(spell.locator('[aria-label="{2}{R}{G}"]')).toHaveCount(1)
  await entries.nth(1).click({ trial: true })
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(ability).toHaveCount(0)
  await expect(entries).toHaveCount(2)
  await page.setViewportSize({ width: 1280, height: 720 })
  await expect(ability).toBeVisible()
  await page.getByRole('button', { name: 'Resolve', exact: true }).click()
  await page.getByRole('button', { name: 'Don’t cast', exact: true }).click()
  // One pass: the cascade resolves without the cast and Bloodbraid Elf still waits on the stack.
  await expect(entries).toHaveCount(1)
  await expect(entries.first().locator('[data-stack-face="spell"]')).toBeVisible()
  await expect(entries.first()).toContainText('Bloodbraid Elf')
  await expect(page.getByRole('button', { name: 'Resolve', exact: true })).toBeVisible()
  const battlefield = page.locator('[data-zone="battlefield"][data-owner="self"]')
  await expect(battlefield.locator('[data-card="Llanowar Elves"]')).toHaveCount(0)
})

test(`mixed stack shows and resolves the first entry`, async ({ page }, info) => {
  test.setTimeout(120_000)
  await authenticateShell(page, 'mixed-stack-proof')
  await startScenario(page, 'stack-cascade-bloodbraid')
  await page.getByRole('button', { name: 'Board options', exact: true }).click()
  await page.getByRole('checkbox', { name: 'Hide card art', exact: true }).check()
  await page.keyboard.press('Escape')
  await expect(page.locator('[data-board]')).toHaveAttribute('data-card-art', 'off')
  readyForVideo.add(page)
  await page.getByRole('button', { name: 'Full control', exact: true }).click()
  await cast(page, { type: 'cast', card: 'Bloodbraid Elf' })
  const entries = page
    .getByRole('complementary', { name: 'Stack', exact: true })
    .getByRole('button')
  await expect(entries).toHaveCount(2)
  await expect(entries.first()).toContainText('Cascade')
  await expect(entries.first()).toHaveAccessibleName(/Resolves next/)
  await expect(entries.nth(1)).toContainText('Bloodbraid Elf')
  await page.mouse.move(24, 90)
  await page.screenshot({ path: info.outputPath('cascade-first.png'), scale: 'css' })
  if (recordDemos) {
    await page.waitForTimeout(1500)
  }
  await page.getByRole('button', { name: 'Resolve', exact: true }).click()
  // Cascade offers the free cast as its own question, not a response window.
  await expect(
    page.getByRole('heading', { name: 'Cast Llanowar Elves without paying its mana cost?' }),
  ).toBeVisible()
  await expect(page.getByRole('button', { name: 'Don’t cast', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Cast', exact: true })).toBeVisible()
  await expect(page.locator('#end-turn')).toBeHidden()
  await page.keyboard.press('Space')
  await expect(entries).toHaveCount(2)
  await expect(entries.first()).toContainText('Llanowar Elves')
  await expect(entries.first()).toHaveAccessibleName(/Resolves next/)
  await expect(entries.nth(1)).toContainText('Bloodbraid Elf')
  await page.mouse.move(24, 90)
  await page.screenshot({ path: info.outputPath('new-spell-first.png'), scale: 'css' })
  if (recordDemos) {
    await page.waitForTimeout(1500)
  }
  await page.getByRole('button', { name: 'Resolve', exact: true }).click()
  const battlefield = page.locator('[data-zone="battlefield"][data-owner="self"]')
  await expect(battlefield.locator('[data-card="Llanowar Elves"]')).toBeVisible()
  await expect(battlefield.locator('[data-card="Bloodbraid Elf"]')).toHaveCount(0)
  await expect(entries).toHaveCount(1)
  await expect(entries.first()).toContainText('Bloodbraid Elf')
  await expect(entries.first()).toHaveAccessibleName(/Resolves next/)
  await page.screenshot({ path: info.outputPath('first-spell-resolved.png'), scale: 'css' })
  if (recordDemos) {
    await page.waitForTimeout(1500)
  }
  await page.getByRole('button', { name: 'Resolve', exact: true }).click()
  await expect(battlefield.locator('[data-card="Bloodbraid Elf"]')).toBeVisible()
  await expect(entries).toHaveCount(0)
  await expect(page.getByRole('button', { name: /^(?:Pass|Next|End turn)$/ })).toBeVisible()
  const state = await page.evaluate(() => window.__greState()!)
  expect(state.diagnostics.errorCount).toBe(0)
  await info.attach('resolved-stack', {
    body: JSON.stringify(state, null, 2),
    contentType: 'application/json',
  })
  await page.screenshot({ path: info.outputPath('stack-resolved.png'), scale: 'css' })
  if (recordDemos) {
    await page.waitForTimeout(1500)
  }
})
