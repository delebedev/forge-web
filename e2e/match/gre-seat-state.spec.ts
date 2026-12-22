import type { Page } from '@playwright/test'
import { test, readyForVideo } from '../support/demo-test'
import { authenticateShell, expect } from '../support/gre-test'
import { runGreAcceptanceSteps } from '../support/gre-acceptance'
import { startPuzzle } from '../support/gre-scenario'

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
  await expect(marks).toContainText('Attacking Liliana of the Veil')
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
    /CREATURE LAND|LAND CREATURE/i,
  )
  await page.screenshot({ path: info.outputPath('land-creature.png') })
})
