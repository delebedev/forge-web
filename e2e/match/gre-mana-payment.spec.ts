import { writeFileSync } from 'node:fs'
import { authenticateShell, expect, handZone } from '../support/gre-test'
import { test, recordDemos, readyForVideo } from '../support/demo-test'
import { startScenario } from '../support/gre-scenario'
import { runGreAcceptanceSteps } from '../support/gre-acceptance'

test('browser AI pays for Arena with three lands and resolves its upkeep', async ({
  page,
}, info) => {
  test.setTimeout(300_000)
  await page.addInitScript(() => {
    localStorage.setItem('forge:gre:priority-flag:hideCardArt', 'false')
  })
  await authenticateShell(page)
  await startScenario(page, 'arena-mana-payment')
  const releaseResponse = await page.request.get('/browser-engine/release.json')
  expect(releaseResponse.ok()).toBe(true)
  const release = await releaseResponse.json()
  const runtime = await page.evaluate(() => {
    const config = JSON.parse(sessionStorage.getItem('forge:gre:lastMatchConfig') ?? '{}')
    return { engineBuild: config.engineBuild, matchId: config.matchId }
  })
  expect(runtime.engineBuild).toBe(release.releaseId)
  await info.attach('loaded-runtime', {
    body: JSON.stringify({ runtime, release }),
    contentType: 'application/json',
  })
  readyForVideo.add(page)
  await runGreAcceptanceSteps(page, {
    steps: [
      {
        pass_until: {
          zone_contains: { side: 'opponent', zone: 'battlefield', card: 'Phyrexian Arena' },
          max_passes: 12,
        },
      },
    ],
  })
  const resolved = await page.evaluate(() => window.__greState()!)
  expect(resolved.turn).toBe(1)
  expect(resolved.stack).toHaveLength(0)
  expect(resolved.life.opp).toBe(40)
  const paidLands = resolved.board.opp.filter((card) =>
    ['Swamp', 'Cabal Stronghold'].includes(card.name),
  )
  expect(paidLands).toHaveLength(3)
  expect(paidLands.every((card) => card.tapped)).toBe(true)
  const libraryBefore = resolved.counts.opp!.library
  const handBefore = resolved.counts.opp!.hand
  const annotationBefore = Math.max(-1, ...resolved.annotations.map((a) => a.seq))
  await page.getByRole('button', { name: 'Full control', exact: true }).click()
  await expect(
    page.getByRole('button', { name: 'Full control · On', exact: true }),
  ).toHaveAttribute('aria-pressed', 'true')
  await runGreAcceptanceSteps(page, {
    steps: [{ pass_until: { opponent_life: 39, max_passes: 40 } }],
  })
  const upkeep = await page.evaluate(() => window.__greState()!)
  expect(upkeep.step).toBe('Upkeep')
  expect(upkeep.activeSeat).not.toBe(upkeep.viewerSeat)
  expect(upkeep.life.opp).toBe(39)
  expect(upkeep.counts.opp!.library).toBe(libraryBefore - 1)
  expect(upkeep.counts.opp!.hand).toBe(handBefore + 1)
  expect(upkeep.stack).toHaveLength(0)
  const types = await page.evaluate(async () => ({
    life: await window.__greEnumValue('AnnotationType', 'ModifiedLife'),
    damage: await window.__greEnumValue('AnnotationType', 'DamageDealt_af5a'),
  }))
  const events = upkeep.annotations.filter((a) => a.seq > annotationBefore)
  expect(events.some((a) => a.types.includes(types.life) && a.details['life']?.includes(-1))).toBe(
    true,
  )
  expect(events.some((a) => a.types.includes(types.damage))).toBe(false)
  await expect
    .poll(() =>
      page.evaluate(() => {
        const state = window.__greState()
        return state?.horizon?.kind === 'actions' && !state.presentationLagging
      }),
    )
    .toBe(true)
  expect((await page.evaluate(() => window.__greState()!)).diagnostics.errorCount).toBe(0)
  await page.mouse.move(20, 200)
  await page.screenshot({ path: info.outputPath('result.png'), scale: 'css' })
  await runGreAcceptanceSteps(page, {
    steps: [{ pass_until: { phase: 'Draw', max_passes: 8 } }],
  })
  const normalDraw = await page.evaluate(() => window.__greState()!)
  expect(normalDraw.turn).toBe(upkeep.turn)
  expect(normalDraw.step).toBe('Draw')
  expect(normalDraw.life.opp).toBe(39)
  expect(normalDraw.counts.opp!.library).toBe(libraryBefore - 2)
  expect(normalDraw.counts.opp!.hand).toBe(handBefore + 2)
  expect(normalDraw.stack).toHaveLength(0)
  expect(normalDraw.diagnostics.errorCount).toBe(0)
  writeFileSync(
    info.outputPath('upkeep-life-loss.json'),
    JSON.stringify({ resolved, upkeep, normalDraw, events, types }, null, 2),
  )
  if (recordDemos) {
    await page.waitForTimeout(1500)
  }
})

test('a cast no source can pay is not offered and leaves the board unchanged', async ({
  page,
}, info) => {
  test.setTimeout(180_000)
  await page.addInitScript(() =>
    localStorage.setItem('forge:gre:priority-flag:hideCardArt', 'true'),
  )
  await authenticateShell(page, 'unpayable-cast')
  await startScenario(page, 'unpayable-orchard-cast', 42)
  await expect(page.locator('[data-board]')).toHaveAttribute('data-card-art', 'off')
  const lions = handZone(page).filter({ hasText: 'Savannah Lions' })
  await expect(lions).toBeVisible({ timeout: 60_000 })
  const notice = page
    .locator('[data-board]')
    .getByRole('status')
    .filter({ hasText: 'mana sources' })
  const before = await page.evaluate(() => window.__greState()!)
  expect(before.actions.some((action) => action.includes('Savannah Lions'))).toBe(false)
  readyForVideo.add(page)
  await lions.click()
  await expect(lions).toBeVisible()
  await expect(notice).toHaveCount(0)
  const orchard = page.locator(
    '[data-zone="battlefield"][data-owner="self"] [data-card="Exotic Orchard"]',
  )
  await expect(orchard).toBeVisible()
  await expect(orchard).not.toHaveAttribute('data-tapped', 'true')
  const state = await page.evaluate(() => window.__greState()!)
  expect(state.diagnostics.errorCount).toBe(0)
  await page.mouse.move(640, 200)
  await page.screenshot({ path: info.outputPath('unpayable-not-offered.png'), scale: 'css' })
  if (recordDemos) {
    await page.waitForTimeout(2500)
  }
})
