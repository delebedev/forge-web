import { transcriptFrames } from '../../client/src/engine/replay/gre-transcript'
import { readBrowserJournal } from '../support/gre-browser-observations'
import { test } from '../support/demo-test'
import { authenticateShell, expect, startPuzzleGame } from '../support/gre-test'
import { loadAcceptanceScenarios, runGreAcceptanceSteps } from '../support/gre-acceptance'

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() =>
    localStorage.setItem('forge:gre:priority-flag:hideCardArt', 'true'),
  )
})

test('the Ring keeps its earned abilities while the bearer changes or leaves', async ({
  page,
}, info) => {
  test.setTimeout(300_000)
  await authenticateShell(page, 'ring-bearer')
  const scenario = loadAcceptanceScenarios('ring').find((s) => s.id === 'ring-bearer-lifecycle')!
  await startPuzzleGame(page, scenario.puzzle)
  const field = page.locator('[data-zone="battlefield"][data-owner="self"]')
  const bearer = field.getByRole('img', { name: 'Ring-bearer' })
  const ring = page.getByRole('button', { name: 'Your emblem: The Ring', exact: true })
  const inspection = page.getByRole('complementary', { name: 'The Ring inspection' })
  const markers = scenario.steps.flatMap((step, i) => ('resolve_stack' in step ? [i + 1] : []))
  expect(markers).toHaveLength(4)
  let from = 0
  async function resolve(i: number) {
    const end = markers[i]!
    await runGreAcceptanceSteps(page, { ...scenario, steps: scenario.steps.slice(from, end) })
    from = end
  }
  await expect(bearer).toHaveCount(0)
  const bears = field.locator('[data-card="Grizzly Bears"]')
  await resolve(0)
  await expect(bearer).toHaveCount(1)
  await expect(bears.getByRole('img', { name: 'Ring-bearer' })).toBeVisible()
  await expect(ring).toContainText('1/4')
  await ring.hover()
  await expect(inspection).toContainText('greater power')
  await expect(inspection).not.toContainText('draw a card')
  const identity = await ring.getAttribute('data-instance-id')
  const first = transcriptFrames((await readBrowserJournal(page))!).length
  await resolve(1)
  await expect(ring).toContainText('2/4')
  await expect(bears.getByRole('img', { name: 'Ring-bearer' })).toBeVisible()
  await ring.hover()
  await expect(inspection).toContainText('draw a card')
  await expect(inspection).not.toContainText('sacrifices')
  await resolve(2)
  await expect(bearer).toHaveCount(1)
  const elves = field.locator('[data-card="Llanowar Elves"]')
  await expect(elves.getByRole('img', { name: 'Ring-bearer' })).toBeVisible()
  await elves.hover()
  await expect(
    page.getByRole('complementary', { name: 'Llanowar Elves inspection' }),
  ).toContainText('Ring-bearer')
  await page.screenshot({ path: info.outputPath('bearer.png') })
  await ring.hover()
  await expect(ring).toContainText('3/4')
  await expect(inspection).toContainText('sacrifices')
  await expect(inspection).not.toContainText('loses 3 life')
  await page.screenshot({ path: info.outputPath('ring.png') })
  const third = transcriptFrames((await readBrowserJournal(page))!).length
  await resolve(3)
  await expect(bearer).toHaveCount(0)
  await expect(ring).toContainText('3/4')
  await expect(ring).toHaveAttribute('data-instance-id', identity!)
  await expect(elves).toHaveCount(0)
  await expect(bears).toBeVisible()

  // Seek through the recorded game, including the metadata collected during play.
  const journal = await readBrowserJournal(page)
  expect(journal).not.toBeNull()
  await page.route(
    (url) => url.pathname === '/ring-proof.greplay.json',
    (route) => route.fulfill({ json: journal }),
  )
  await page.goto('/play/replay?src=/ring-proof.greplay.json')
  await page.getByRole('button', { name: 'Start replay', exact: true }).click({ timeout: 10_000 })
  const scrub = page.getByRole('slider', { name: 'Scrub' })
  await scrub.fill(String(third))
  await expect(elves.getByRole('img', { name: 'Ring-bearer' })).toBeVisible()
  await ring.hover()
  await expect(inspection).toContainText('sacrifices')
  await scrub.fill(String(first))
  await expect(bears.getByRole('img', { name: 'Ring-bearer' })).toBeVisible()
  await expect(ring).toContainText('1/4')
  await expect(inspection).toContainText('greater power')
  await expect(inspection).not.toContainText('sacrifices')
  await scrub.press('End')
  await expect(ring).toContainText('3/4')
  await expect(bearer).toHaveCount(0)
})
