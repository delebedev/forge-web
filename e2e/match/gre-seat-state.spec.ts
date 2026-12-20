import type { Page } from '@playwright/test'
import { test, readyForVideo } from '../support/demo-test'
import { authenticateShell, expect } from '../support/gre-test'
import { runGreAcceptanceSteps } from '../support/gre-acceptance'
import { startPuzzle } from '../support/gre-scenario'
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

async function startSeatPuzzle(page: Page, text: string) {
  await page.addInitScript(() => {
    localStorage.setItem('forge:gre:priority-flag:hideCardArt', 'true')
  })
  await authenticateShell(page)
  await startPuzzle(page, 'seat-state', text)
  readyForVideo.add(page)
}

const yours = (page: Page) =>
  page.getByRole('group', { name: 'Your counters and designations', exact: true })
const theirs = (page: Page) =>
  page.getByRole('group', { name: "Opponent's counters and designations", exact: true })

test('commander damage, speed and the companion reach the plates', async ({ page }, info) => {
  test.setTimeout(480_000)
  await startSeatPuzzle(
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

test('an attacker shows the planeswalker it attacks through combat', async ({ page }, info) => {
  test.setTimeout(360_000)
  await startSeatPuzzle(
    page,
    puzzle(
      'Attack targets',
      `humanhand=Mountain
humanbattlefield=Raging Goblin;Raging Goblin;Mountain
aibattlefield=Liliana of the Veil|Counters:LOYALTY=3`,
    ),
  )
  // Full control stops at every combat step, so the marks can be read while blocks are declared.
  await page.getByRole('button', { name: 'Full control', exact: true }).click({ timeout: 60_000 })
  await expect(
    page.getByRole('button', { name: 'Full control · On', exact: true }),
  ).toHaveAttribute('aria-pressed', 'true')
  await runGreAcceptanceSteps(page, {
    steps: [{ pass_until: { prompt: 'DeclareAttackersReq', max_passes: 6 } }],
  })
  await runGreAcceptanceSteps(page, {
    steps: [
      {
        attack: {
          cards: ['Raging Goblin'],
          target: { side: 'opponent', zone: 'battlefield', card: 'Liliana of the Veil' },
        },
      },
    ],
  })
  const marks = page.locator('[aria-description="Attacks Liliana of the Veil"]')
  await expect(marks).toHaveCount(1)
  await expect(marks).toContainText('→ Liliana of the Veil')
  await expect(
    page.locator('[data-card="Liliana of the Veil"]').first(),
  ).toHaveAccessibleDescription(/Attacked by 1 creature/)
  await runGreAcceptanceSteps(page, { steps: [{ pass_until: { phase: 'DeclareBlock' } }] })
  await expect(marks).toHaveCount(1)
  await page.screenshot({ path: info.outputPath('attack-target.png') })
})

test('a land creature sits with the creatures', async ({ page }, info) => {
  test.setTimeout(240_000)
  await startSeatPuzzle(page, puzzle('Land creature', 'humanbattlefield=Dryad Arbor;Forest;Forest'))
  const creatures = page.getByRole('region', { name: 'Your creatures', exact: true })
  await expect(creatures.locator('[data-card="Dryad Arbor"]')).toBeVisible()
  await expect(creatures.locator('[data-card="Dryad Arbor"]')).toContainText(
    /CREATURE LAND|LAND CREATURE/,
  )
  await page.screenshot({ path: info.outputPath('land-creature.png') })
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
  // The recovery restores the game but not the damage dealt before it, so each commander's total
  // on each plate reads unknown, never 0.
  for (const owner of ['Your', "Opponent's"]) {
    const plate = page.getByRole('group', {
      name: `${owner} counters and designations`,
      exact: true,
    })
    await expect(
      plate.getByRole('button', { name: /^Commander damage from .+ unknown$/ }),
    ).toHaveCount(1)
  }
  await expect(page.getByRole('button', { name: /^Commander damage from .+ of 21$/ })).toHaveCount(
    0,
  )
  await page
    .getByRole('button', { name: /^Commander damage from .+ unknown$/ })
    .first()
    .click()
  await expect(page.getByRole('dialog')).toContainText('before the game was restored is not known')
  await page.screenshot({ path: info.outputPath('commander-recovered.png') })
})
