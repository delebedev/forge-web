import { authenticateShell, expect } from '../support/gre-test'
import { recordDemos, readyForVideo, test } from '../support/demo-test'
import { readBrowserJournal } from '../support/gre-browser-observations'

test(`Commander free mulligan keeps seven before a later bottom choice`, async ({
  page,
  gre: _gre,
}, info) => {
  test.setTimeout(300_000)
  await authenticateShell(page)
  await page.goto('/play/game?traffic=smoke')
  await page.evaluate(async () => {
    const modulePath = '/src/engine/runtime/gre-session.ts'
    const { greSession } = await import(modulePath)
    const config = {
      execution: 'browser' as const,
      gameType: 'commander' as const,
      seat1Deck: '[Commander]\n1 Isamaru, Hound of Konda\n[Deck]\n99 Plains',
      seat2Deck: '[Commander]\n1 Isamaru, Hound of Konda\n[Deck]\n99 Plains',
      seed: 42,
    }

    greSession.startBrowser(config)
  })
  await page.waitForURL(/\/match\/commander/)
  const opening = page.locator('[data-prompt="mulligan"]')
  const startupError = page
    .getByRole('alert')
    .filter({ hasText: /Browser game (could not start|stopped)/ })
  await expect
    .poll(async () => (await opening.isVisible()) || (await startupError.isVisible()), {
      timeout: 240_000,
    })
    .toBe(true)
  await expect(startupError).toBeHidden()
  const hand = page.locator('[data-zone="hand"][data-owner="self"] [data-card]')
  await expect(opening).toBeVisible()
  await expect(opening).toContainText('Your next mulligan is free.')
  const deal = await readBrowserJournal(page)
  expect(deal).not.toBeNull()
  expect(await page.evaluate(() => window.__greState()!.matchId)).toMatch(/^browser-/)
  await expect(hand).toHaveCount(7)
  await page.getByRole('button', { name: 'Board options', exact: true }).click()
  await page.getByRole('checkbox', { name: 'Hide card art', exact: true }).check()
  await page.keyboard.press('Escape')
  await expect(page.locator('[data-board]')).toHaveAttribute('data-card-art', 'off')
  readyForVideo.add(page)

  await opening.getByRole('button', { name: 'Mulligan', exact: true }).click()
  await expect(opening).toBeVisible()
  await expect(opening).toContainText('You have taken 1 mulligan.')
  await page.screenshot({ path: info.outputPath('free-redraw.png') })
  if (recordDemos) {
    await page.waitForTimeout(1000)
  }
  await expect(hand).toHaveCount(7)

  await opening.getByRole('button', { name: 'Mulligan', exact: true }).click()
  await expect(opening).toBeVisible()
  await expect(opening).toContainText('You have taken 2 mulligans.')
  await expect(hand).toHaveCount(7)
  await opening.getByRole('button', { name: 'Keep hand', exact: true }).click()
  const grouping = page.locator('[data-prompt="group"]')
  await expect(grouping).toBeVisible()
  await expect(grouping.locator('[data-zone="hand"] [data-instance-id]')).toHaveCount(7)
  const selected = grouping.locator('[data-zone="hand"] [data-instance-id]').first()
  const bottomedIid = Number(await selected.getAttribute('data-instance-id'))
  expect(bottomedIid).toBeGreaterThan(0)
  await expect(grouping.getByRole('heading')).toHaveText('Put 1 card on the bottom')
  const submit = grouping.getByRole('button', { name: 'Confirm' })
  await expect(submit).toBeDisabled()
  await selected.click()
  await expect(selected).toHaveAttribute('aria-pressed', 'true')
  await expect(grouping).toContainText('1 of 1 selected')
  await expect(submit).toBeEnabled()
  await submit.click()
  await expect(grouping).toBeHidden()
  await expect
    .poll(() => page.evaluate(() => window.__greState()!.actions.length))
    .toBeGreaterThan(0)
  const after = await page.evaluate(() => window.__greState()!)
  expect(after.hand.map((card) => card.iid)).not.toContain(bottomedIid)
  expect([1, 2]).toContain(after.turn)
  expect(after.hand).toHaveLength(after.turn === 1 ? 6 : 7)
  await page.screenshot({ path: info.outputPath('after-bottom.png') })
  if (recordDemos) {
    await page.waitForTimeout(1000)
    return
  }

  // The same seven cards remain visible in replay, with no live decision controls.
  await page.route(
    (url) => url.pathname === '/opening.greplay.json',
    (route) => route.fulfill({ json: deal }),
  )
  await page.goto('/play/replay?src=/opening.greplay.json')
  await page.getByRole('button', { name: 'Start replay', exact: true }).click({ timeout: 10_000 })
  const scrub = page.getByRole('slider', { name: 'Scrub' })
  await scrub.fill((await scrub.getAttribute('max'))!)
  const replay = page.getByRole('dialog', { name: 'Opening hand' })
  await expect(replay).toBeVisible()
  await expect(replay.locator('[data-zone="hand"] [data-instance-id]')).toHaveCount(7)
  await expect(page.getByRole('button', { name: /^(Mulligan|Keep hand)$/ })).toHaveCount(0)
  await expect(page.locator('[data-board] #answers')).toBeHidden()
})
