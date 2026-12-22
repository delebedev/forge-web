import { startScenario } from '../support/gre-scenario'
import { authenticateShell, expect, startPuzzleGame, test } from '../support/gre-test'
import { loadAcceptanceScenarios, runGreAcceptanceSteps } from '../support/gre-acceptance'
import { ENGINE_WORKER } from '../support/engine-worker'

for (const branch of ['sacrifice', 'discard'] as const) {
  test(`additional cost: ${branch} displays and pays the offered branch`, async ({
    page,
  }, info) => {
    test.setTimeout(300_000)
    await page.addInitScript(() =>
      localStorage.setItem('forge:gre:priority-flag:hideCardArt', 'true'),
    )
    await authenticateShell(page, 'cost-proof')
    await startScenario(page, 'cost-choice')
    await expect(page.locator('[data-board]')).toHaveAttribute('data-card-art', 'off')

    expect(page.workers().some((worker) => ENGINE_WORKER.test(worker.url()))).toBe(true)

    await runGreAcceptanceSteps(page, { steps: [{ cast: 'Demand Answers' }] })
    const prompt = page.locator('[data-prompt="castingOptions"]')
    await expect(prompt.locator('button[data-choice-id]')).toHaveCount(2)
    const labels = await prompt.locator('button[data-choice-id]').allTextContents()
    expect(labels).toHaveLength(2)
    expect(labels[0]).toContain('Sacrifice an artifact')
    expect(labels[1]).toContain('Discard a card')
    await page.screenshot({ path: info.outputPath('cost-choices.png') })
    const card = branch === 'sacrifice' ? 'Ornithopter' : 'Grizzly Bears'
    await runGreAcceptanceSteps(
      page,
      {
        steps: [
          { choose: { optional_cost: branch, label: labels[branch === 'sacrifice' ? 0 : 1] } },
          {
            select_cost: { zone: branch === 'sacrifice' ? 'battlefield' : 'hand', cards: [card] },
          },
          { resolve_stack: {} },
          {
            expect: {
              all: [
                { zone_contains: { side: 'ours', zone: 'graveyard', card: 'Demand Answers' } },
                { zone_contains: { side: 'ours', zone: 'graveyard', card } },
                {
                  zone_contains: {
                    side: 'ours',
                    zone: branch === 'sacrifice' ? 'hand' : 'battlefield',
                    card: branch === 'sacrifice' ? 'Grizzly Bears' : 'Ornithopter',
                  },
                },
                {
                  zone_count: {
                    side: 'ours',
                    zone: 'hand',
                    count: branch === 'sacrifice' ? 3 : 2,
                  },
                },
                { zone_count: { side: 'ours', zone: 'graveyard', count: 2 } },
                { stack_empty: true },
              ],
            },
          },
        ],
      },
      { stepDelayMs: 500 },
    )
    await page.screenshot({ path: info.outputPath('paid-and-drawn.png') })
    await page.waitForTimeout(1200)
  })
}

for (const branch of ['life', 'discard'] as const) {
  test(`life cost: ${branch} displays and pays before destroying the target`, async ({
    page,
  }, info) => {
    test.setTimeout(300_000)
    await page.addInitScript(() =>
      localStorage.setItem('forge:gre:priority-flag:hideCardArt', 'true'),
    )
    await authenticateShell(page, 'life-cost-proof')
    await startScenario(page, 'life-cost-choice')
    await expect(page.locator('[data-board]')).toHaveAttribute('data-card-art', 'off')
    await runGreAcceptanceSteps(page, { steps: [{ cast: 'Bitter Triumph' }] })
    const prompt = page.locator('[data-prompt="castingOptions"]')
    await expect(prompt.locator('button[data-choice-id]')).toHaveCount(2)
    const labels = await prompt.locator('button[data-choice-id]').allTextContents()
    expect(labels[0]).toContain('Pay 3 life')
    expect(labels[1]).toContain('Discard a card')
    await page.screenshot({ path: info.outputPath('life-cost-choices.png') })
    await runGreAcceptanceSteps(
      page,
      {
        steps: [
          { choose: { optional_cost: branch, label: labels[branch === 'life' ? 0 : 1] } },
          { target: { side: 'opponent', zone: 'battlefield', card: 'Centaur Courser' } },
          ...(branch === 'discard'
            ? [{ select_cost: { zone: 'hand', cards: ['Grizzly Bears'] } }]
            : []),
          { resolve_stack: {} },
          {
            expect: {
              all: [
                { our_life: branch === 'life' ? 17 : 20 },
                { zone_contains: { side: 'ours', zone: 'graveyard', card: 'Bitter Triumph' } },
                {
                  zone_contains: { side: 'opponent', zone: 'graveyard', card: 'Centaur Courser' },
                },
                { zone_contains: { side: 'opponent', zone: 'battlefield', card: 'Ornithopter' } },
                { zone_count: { side: 'ours', zone: 'hand', count: branch === 'life' ? 2 : 1 } },
                {
                  zone_contains: {
                    side: 'ours',
                    zone: branch === 'life' ? 'hand' : 'graveyard',
                    card: 'Grizzly Bears',
                  },
                },
                { stack_empty: true },
              ],
            },
          },
        ],
      },
      { stepDelayMs: 500 },
    )
    await page.screenshot({ path: info.outputPath('life-cost-paid.png') })
  })
}

for (const kick of [true, false]) {
  test(`kicker cost: ${kick ? 'pay' : 'decline'} shows the amount and resolves its branch`, async ({
    page,
  }, info) => {
    test.setTimeout(300_000)
    await page.addInitScript(() =>
      localStorage.setItem('forge:gre:priority-flag:hideCardArt', 'true'),
    )
    await authenticateShell(page, 'kicker-cost-proof')
    await startScenario(page, 'kicker-cost-choice')
    await runGreAcceptanceSteps(page, { steps: [{ cast: 'Shivan Fire' }] })
    const prompt = page.locator('[data-prompt="castingOptions"]')
    const kicker = prompt.locator('button[data-option-type="3"]')
    await expect(kicker).toContainText('Kicker')
    await expect(kicker.getByRole('img', { name: '4', exact: true }).first()).toBeVisible()
    await page.screenshot({ path: info.outputPath('kicker-cost-choices.png') })
    await runGreAcceptanceSteps(
      page,
      {
        steps: [
          {
            choose: {
              optional_cost: 'kicker',
              label: kick
                ? (await kicker.getAttribute('aria-label'))!
                : 'Cast without an additional cost',
            },
          },
          { target: { side: 'opponent', zone: 'battlefield', card: 'Centaur Courser' } },
          { resolve_stack: {} },
          {
            expect: {
              all: [
                { zone_contains: { side: 'ours', zone: 'graveyard', card: 'Shivan Fire' } },
                {
                  zone_contains: {
                    side: 'opponent',
                    zone: kick ? 'graveyard' : 'battlefield',
                    card: 'Centaur Courser',
                  },
                },
                { zone_contains: { side: 'opponent', zone: 'battlefield', card: 'Ornithopter' } },
                { zone_contains: { side: 'ours', zone: 'hand', card: 'Island' } },
                { stack_empty: true },
              ],
            },
          },
        ],
      },
      { stepDelayMs: 500 },
    )
    await page.screenshot({ path: info.outputPath('kicker-cost-paid.png') })
  })
}

test(`offspring cost: Forge title pays and creates a token copy`, async ({ page }, info) => {
  test.setTimeout(300_000)
  await page.addInitScript(() =>
    localStorage.setItem('forge:gre:priority-flag:hideCardArt', 'true'),
  )
  await authenticateShell(page, 'offspring-cost-proof')
  await startScenario(page, 'offspring-cost-choice')
  await runGreAcceptanceSteps(page, { steps: [{ cast: 'Coruscation Mage' }] })
  const offspring = page.locator('[data-prompt="castingOptions"] button[data-option-type="5"]')
  await expect(offspring).toHaveAccessibleName('Offspring {2}')
  await expect(offspring.locator('.cast-label').getByRole('img', { name: '2' })).toBeVisible()
  await page.screenshot({ path: info.outputPath('offspring-cost-choice.png') })
  await runGreAcceptanceSteps(
    page,
    {
      steps: [
        { choose: { optional_cost: 'offspring', label: 'Offspring {2}' } },
        { resolve_stack: {} },
        {
          expect: {
            all: [
              { zone_contains: { side: 'ours', zone: 'battlefield', card: 'Coruscation Mage' } },
              { zone_contains: { side: 'opponent', zone: 'battlefield', card: 'Ornithopter' } },
              { zone_contains: { side: 'ours', zone: 'hand', card: 'Island' } },
              { stack_empty: true },
            ],
          },
        },
      ],
    },
    { stepDelayMs: 500 },
  )
  const battlefield = page.locator('[data-zone="battlefield"][data-owner="self"]')
  const mages = battlefield.locator('[data-card="Coruscation Mage"]')
  await expect(mages).toHaveCount(2)
  await expect(mages.locator('[data-pt="1/1"]')).toHaveCount(1)
  await expect(page.getByRole('region', { name: 'Your lands' })).toHaveAccessibleDescription(
    '4 tapped lands',
  )
  await page.screenshot({ path: info.outputPath('offspring-cost-paid.png') })
})

test('Zurgo offers Dash by name and returns to hand when chosen', async ({ page }, info) => {
  test.setTimeout(180_000)
  await page.addInitScript(() =>
    localStorage.setItem('forge:gre:priority-flag:hideCardArt', 'true'),
  )
  await authenticateShell(page, 'dash-choice')
  const scenario = loadAcceptanceScenarios('mechanics-protocol').find(
    (s) => s.id === 'dash-zurgo-bellstriker',
  )!
  await startPuzzleGame(page, scenario.puzzle)
  const card = 'Zurgo Bellstriker'
  await runGreAcceptanceSteps(page, {
    steps: [
      { expect: { action: { type: 'cast', card, alt_cost: 'dash' } } },
      { expect: { action_not_available: { type: 'cast', card, alt_cost: 'blitz' } } },
    ],
  })
  await page
    .locator('[data-zone="hand"][data-owner="self"] [data-card="Zurgo Bellstriker"]')
    .click()
  const dialog = page.getByRole('dialog', { name: 'Choose an action for Zurgo Bellstriker' })
  await expect(dialog.locator('[data-alternative-cost="false"]')).toHaveAccessibleName(
    'Cast Zurgo Bellstriker · {R}',
  )
  await expect(dialog.locator('[data-alternative-keyword="dash"]')).toHaveAccessibleName(
    'Cast Zurgo Bellstriker (Dash) · {1}{R}',
  )
  await page.screenshot({ path: info.outputPath('dash-offer.png') })
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await runGreAcceptanceSteps(page, scenario)
})

test('Foretell finds the offered exile cast on a later turn without turning the card face up', async ({
  page,
}) => {
  test.setTimeout(120_000)
  await page.addInitScript(() =>
    localStorage.setItem('forge:gre:priority-flag:hideCardArt', 'true'),
  )
  await authenticateShell(page, 'foretell-cost')
  const scenario = loadAcceptanceScenarios('mechanics-protocol').find(
    (s) => s.id === 'foretell-depart-the-realm-lifecycle',
  )!
  await startPuzzleGame(page, scenario.puzzle)
  const fromExile = scenario.steps.findIndex(
    (step) =>
      typeof step['cast'] === 'object' && (step['cast'] as { zone?: string }).zone === 'exile',
  )
  expect(fromExile).toBeGreaterThan(0)
  await runGreAcceptanceSteps(page, { steps: scenario.steps.slice(0, fromExile) })
  const offer = page.locator(
    '[data-non-hand-action][data-source-zone="6"] [data-card="Face-down card"]',
  )
  await expect(offer.getByText('Depart the Realm', { exact: true })).toBeVisible()
  await expect(offer).toHaveAccessibleName(/Cast Depart the Realm \(Foretell\) from exile/)
  await runGreAcceptanceSteps(page, { steps: scenario.steps.slice(fromExile) })
})
