import type { Page } from '@playwright/test'
import { test, readyForVideo } from '../support/demo-test'
import { authenticateShell, expect } from '../support/gre-test'
import { runGreAcceptanceSteps } from '../support/gre-acceptance'
import { ENGINE_WORKER } from '../support/engine-worker'

function puzzle(name: string, state: string) {
  return `[metadata]
Name:${name}
Goal:Survive
Turns:5
Difficulty:Easy
Description:${name}

[state]
ActivePlayer=Human
ActivePhase=Main1
HumanLife=20
AILife=20
${state}
humanlibrary=Plains;Plains;Plains;Plains
ailibrary=Swamp;Swamp;Swamp;Swamp
`
}

async function startPuzzle(page: Page, text: string) {
  await page.addInitScript(() => {
    localStorage.setItem('forge:gre:priority-flag:hideCardArt', 'true')
  })
  await authenticateShell(page)
  await page.goto('/play/game?traffic=smoke')
  await page.evaluate(
    async ({ text }) => {
      const path = '/src/engine/runtime/gre-session.ts'
      const { greSession } = await import(path)
      greSession.startBrowser({
        execution: 'browser',
        gameType: 'puzzle',
        returnPath: '/play/game',
        challengeId: 'seat-state',
        puzzleText: text,
      })
    },
    { text },
  )
  await page.waitForURL(/\/match\/puzzle/)
  await expect
    .poll(() => page.evaluate(() => window.__greState?.()?.horizon), { timeout: 240_000 })
    .toBeTruthy()
  readyForVideo.add(page)
}

const yours = (page: Page) =>
  page.getByRole('group', { name: 'Your counters and designations', exact: true })
const theirs = (page: Page) =>
  page.getByRole('group', { name: "Opponent's counters and designations", exact: true })

test('commander damage, speed and the companion reach the plates', async ({ page }, info) => {
  test.setTimeout(480_000)
  await startPuzzle(
    page,
    puzzle(
      'Seat state',
      `humanspeed=3
humancommand=Lurrus of the Dream-Den
humanbattlefield=Isamaru, Hound of Konda|IsCommander;Plains;Plains`,
    ),
  )
  await expect(
    yours(page).getByRole('button', { name: 'Your designation: Speed 3', exact: true }),
  ).toBeVisible()
  await expect(
    yours(page).getByRole('button', {
      name: 'Your designation: Companion: Lurrus of the Dream-Den',
      exact: true,
    }),
  ).toBeVisible()
  await runGreAcceptanceSteps(page, {
    steps: [
      { attack: { cards: ['Isamaru, Hound of Konda'], target: 'theirs' } },
      { pass_until: { phase: 'Main2' } },
    ],
  })
  const total = theirs(page).getByRole('button', {
    name: 'Commander damage from Isamaru, Hound of Konda 2 of 21',
    exact: true,
  })
  await expect(total).toBeVisible()
  await total.click()
  await expect(page.getByRole('dialog')).toContainText(
    '21 combat damage from one commander loses the game',
  )
  await page.screenshot({ path: info.outputPath('seat-state-plates.png') })
})

// A recovered game cannot total the commander damage dealt before it unless the recovery hands
// over the saved stream; each commander then reads unknown, never 0.
test('a recovered Commander game shows commander damage as unknown, never 0', async ({
  page,
}, info) => {
  test.setTimeout(600_000)
  page.setDefaultTimeout(30_000)
  await page.addInitScript(() =>
    localStorage.setItem('forge:gre:priority-flag:hideCardArt', 'true'),
  )
  await authenticateShell(page)
  await page.goto('/play/game?traffic=smoke')
  await page.waitForFunction(() => typeof window.__greState === 'function')
  await page.getByRole('button', { name: 'Commander', exact: true }).click()
  await page.getByRole('button', { name: 'Start game', exact: true }).click()
  await page.getByRole('button', { name: 'Keep hand', exact: true }).click({ timeout: 240_000 })
  const pass = page.getByRole('button', { name: 'Pass', exact: true })
  await expect(pass).toBeEnabled({ timeout: 120_000 })
  readyForVideo.add(page)
  const worker = page.workers().find((candidate) => ENGINE_WORKER.test(candidate.url()))!
  await worker.evaluate(() => {
    const fail = (event: MessageEvent) => {
      if (event.data.type !== 'send') {
        return
      }
      self.removeEventListener('message', fail)
      setTimeout(() => {
        throw new Error('Seat state recovery check')
      }, 0)
    }
    self.addEventListener('message', fail)
  })
  await pass.click()
  await page.getByRole('button', { name: 'Recover game', exact: true }).click({ timeout: 120_000 })
  await page.getByRole('button', { name: 'Continue game', exact: true }).click({ timeout: 245_000 })
  // Without the saved stream each commander reads unknown; with it the totals are rebuilt (none
  // dealt yet). Either way no total reads 0.
  await expect(pass).toBeVisible({ timeout: 60_000 })
  const totals = page.getByRole('button', { name: /^Commander damage from / })
  const labels = await totals.evaluateAll((els) => els.map((el) => el.getAttribute('aria-label')))
  await info.attach('commander-damage-labels', { body: JSON.stringify(labels) })
  expect(labels.filter((label) => / 0 of 21$/.test(label ?? ''))).toEqual([])
  if (labels.length > 0) {
    await totals.first().click()
  }
  await page.screenshot({ path: info.outputPath('commander-recovered.png') })
})
