import { type Locator, type Page } from '@playwright/test'
import { expect, startPuzzleGame, test } from '../support/gre-test'

/** Pass only a visible priority decision, once per engine position, until the requested UI is ready. */
async function passTo(page: Page, goal: Locator): Promise<void> {
  const pass = page
    .getByRole('button', { name: /^(?:Pass|Next|End turn|Resolve)$/ })
    .and(page.locator('button:enabled'))
  for (let step = 0; step < 20; step++) {
    await expect(goal.or(pass).first()).toBeVisible()
    if (await goal.isVisible()) {
      return
    }
    const before = await page.evaluate(() => window.__greState()?.gsId)
    await pass.click()
    await page.waitForFunction((id) => window.__greState()?.gsId !== id, before)
  }
  await expect(goal).toBeVisible()
}

// A player can choose three opponents and still get a duel or the wrong decks.
// Only a real launch connects the setup choices to the worker's opening hands and first decision.
test('start a four-deck Commander game from desktop setup and keep the opening hand', async ({
  page,
}, info) => {
  await page.goto('/play/game?seed=117')
  await page.getByRole('button', { name: 'Krenko - Goblin Swarm 100 cards' }).click()
  await page.getByRole('combobox', { name: 'Commander table' }).selectOption('pod')
  const lineup = page.getByRole('group', { name: 'Opposing commanders' })
  for (const slot of await lineup.getByRole('combobox').all()) {
    await expect(slot.getByRole('option')).toHaveText([
      "Atraxa, Praetors' Voice",
      'Giada, Font of Hope',
      'Teval, the Balanced Scale',
      'Vivi Ornitier',
      "Y'shtola, Night's Blessed",
      'Cloud, Ex-SOLDIER',
      'The Ur-Dragon',
      'Hearthhull, the Worldseed',
      'Krenko, Mob Boss',
    ])
  }
  const selected = lineup.locator('option:checked')
  const recommended = await selected.allTextContents()
  expect(new Set(recommended).size).toBe(3)
  await lineup
    .getByRole('combobox', { name: 'Opponent 2' })
    .selectOption({ label: 'Cloud, Ex-SOLDIER' })
  const commanders = await selected.allTextContents()
  expect(commanders).toEqual([recommended[0], 'Cloud, Ex-SOLDIER', recommended[2]])
  await page.getByRole('button', { name: 'Start game', exact: true }).click()
  const pod = page.locator('[data-tabletop="pod"]')
  await expect(pod.locator('[data-seat-id]')).toHaveCount(4, { timeout: 120_000 })
  await expect(pod.getByRole('button', { name: /, 40 life$/ })).toHaveCount(4)
  await page.getByRole('button', { name: 'Keep hand', exact: true }).click()
  // The AIs can take their opening turns before the human gets a main phase.
  await expect(
    pod
      .getByRole('region', { name: 'Hand', exact: true })
      .getByRole('button', { name: /^Play / })
      .first(),
  ).toBeVisible({
    timeout: 30_000,
  })
  for (const [index, commander] of commanders.entries()) {
    await expect(
      pod.locator('[data-seat-id="' + (index + 2) + '"] [data-seat-name]').last(),
    ).toHaveText(commander)
  }
  await expect(pod.locator('#hand [data-card]').first()).toBeVisible()
  await pod.locator('[data-seat-id="4"] .zones').click()
  await expect(page.locator('#zone-title')).toContainText(commanders[2]!)
  await page.getByRole('button', { name: 'Return to table' }).click()
  await pod.locator('[data-seat-id="3"] .zones').focus()
  await page.keyboard.press('Shift+Z')
  await expect(page.locator('#zone-title')).toContainText(commanders[1]!)
  await page.getByRole('button', { name: 'Return to table' }).click()
  await page.screenshot({ path: info.outputPath('four-deck-game.png') })
})

// After a seat leaves, reloading can lose the open target choice or send a spell to the wrong player.
// Only a page reload exercises browser storage, worker replay and the resumed choice through victory.
test('split an attack, reload a target choice after eliminating seat 3, and win the table', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await startPuzzleGame(page, 'commander-pod-combat')
  const table = page.locator('[data-tabletop="pod"]')
  const seat = (id: number) => table.locator('[data-seat-id="' + id + '"]')
  const life = (id: number, total: number) =>
    seat(id).getByRole('button', { name: new RegExp(', ' + total + ' life$') })
  await expect(table.locator('[data-seat-id]')).toHaveCount(4)
  await expect(life(2, 4)).toBeVisible()
  await expect(life(3, 2)).toBeVisible()
  await expect(life(4, 3)).toBeVisible()

  await passTo(page, table.getByRole('heading', { name: 'Declare attackers' }))
  // A pod needs a defender before a whole team can be declared.
  await table.getByRole('button', { name: 'All attack', exact: true }).click()
  await expect(table.getByText('Choose a highlighted defender.')).toBeVisible()
  await table.locator('button[data-defender-id="4"]').click()
  await expect(table.locator('[data-kind="attack"] [data-to="4"]')).toHaveCount(2)
  await table.getByRole('button', { name: 'Cancel attacks', exact: true }).click()
  await expect(table.locator('[data-kind="attack"]')).toHaveCount(0)
  for (const [card, defender] of [
    ['Savannah Lions', 2],
    ['Elite Vanguard', 3],
  ] as const) {
    const attacker = table.locator('button[data-controller-seat="1"][data-card="' + card + '"]')
    await attacker.click()
    await table.locator('button[data-defender-id="' + defender + '"]').click()
    await expect(attacker).toHaveClass(/selected/)
  }
  const commit = table.getByRole('button', { name: 'Attack with 2', exact: true })
  await page.screenshot({ path: info.outputPath('split-attack.png') })
  await expect(commit).toBeInViewport({ ratio: 1 })
  await commit.click()
  await passTo(page, table.locator('[data-seat-id="3"][data-eliminated]'))
  await expect(life(2, 2)).toBeVisible()
  await expect(life(4, 3)).toBeVisible()
  await page.screenshot({ path: info.outputPath('three-players.png') })

  async function burn(card: string, defender: number, onTargets?: () => Promise<void>) {
    const cast = table.locator('#hand button.possible[data-card="' + card + '"]')
    await passTo(page, cast)
    await cast.click()
    const target = table.locator('button[data-player-seat="' + defender + '"].possible')
    await expect(target).toBeEnabled()
    await onTargets?.()
    if (card === 'Shock') {
      await table.locator('#headline').focus()
      await page.keyboard.press('Tab')
      await expect(target).toBeFocused()
      await page.keyboard.press('Enter')
    } else {
      await target.click()
    }
    const submit = table
      .getByRole('button', { name: /^Confirm(?: \(\d+\))?$/ })
      .and(table.locator('button:enabled'))
    await expect.poll(async () => !(await target.count()) || (await submit.isVisible())).toBe(true)
    if (await submit.isVisible()) {
      await submit.click()
    }
  }
  await burn('Lightning Bolt', 4, async () => {
    const before = await page.evaluate(() => window.__greState()!)
    expect(before.horizon?.kind).toBe('targets')
    await page.reload()
    await expect
      .poll(() => page.evaluate(() => window.__greState?.()?.positionKey), {
        timeout: 60_000,
      })
      .toBe(before.positionKey)
    await expect(table.locator('[data-seat-id]')).toHaveCount(4)
    await expect(seat(3)).toHaveAttribute('data-eliminated', '')
    await expect(table.locator('button[data-player-seat="3"]')).toBeDisabled()
    for (const [id, total] of [
      [2, 2],
      [4, 3],
    ] as const) {
      await expect(life(id, total)).toBeEnabled()
      await seat(id).locator('.zones').click()
      const hand = page.getByRole('dialog').locator('[data-list=enemy] [data-hand]')
      await expect(hand).toHaveAttribute('data-count', '1')
      await expect(hand.getByRole('button')).toHaveCount(0)
      await page.getByRole('button', { name: 'Return to table' }).click()
    }
    await page.screenshot({ path: info.outputPath('resumed-target.png') })
  })
  await passTo(page, table.locator('[data-seat-id="4"][data-eliminated]'))
  await burn('Shock', 2)
  const result = page.getByRole('heading', { name: 'Victory' })
  // The terminal snapshot may retire the input controls before the result panel opens.
  await passTo(page, result)
  expect((await page.evaluate(() => window.__greState()))?.outcome?.result).toBe('win')
  await page.screenshot({ path: info.outputPath('winner.png') })
})
