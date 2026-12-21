import { expect, test, type Page } from '@playwright/test'
import { stubCardArt } from '../support/card-art'

/**
 * A tab can hold a page from an older release for days (a phone restores it from cache, or the
 * player goes back to it), while the engine files come from the live release. When the page's
 * release check misses that, the live worker refuses the page's start. The page then reloads onto
 * the live release once and continues the start there; a page that comes back still refused
 * offers one Reload page button instead of a restart the worker would refuse again.
 */

/**
 * Makes this page speak the protocol before the live worker's, as a page from an older release
 * does. `until-reload`: only until the page reloads for a start. `until-marked`: until the test
 * marks the tab current.
 */
function olderPage(page: Page, mode: 'until-reload' | 'until-marked'): Promise<void> {
  return page.addInitScript((mode) => {
    const older =
      mode === 'until-reload'
        ? !sessionStorage.getItem('forge:release:startReloadFrom')
        : sessionStorage.getItem('e2e:page') !== 'current'
    if (!older) {
      return
    }
    const post = Worker.prototype.postMessage
    Worker.prototype.postMessage = function (this: Worker, message: unknown, ...rest: never[]) {
      const command = message as { type?: string; protocol?: number }
      return post.call(
        this,
        command?.type === 'initialize' ? { ...command, protocol: command.protocol! - 1 } : message,
        ...rest,
      )
    }
  }, mode)
}

/** Counts the documents the tab loads from now on. */
function documentLoads(page: Page): () => number {
  let loads = 0
  page.on('domcontentloaded', () => loads++)
  return () => loads
}

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })

test.use({ viewport: { width: 390, height: 844 } })
test.beforeEach(({ page }) => stubCardArt(page))

async function startCommander(page: Page) {
  await page.goto('/play/game?traffic=smoke')
  await button(page, 'Constructed').click()
  await button(page, 'Commander').click()
  const decks = page.getByRole('region', { name: 'Choose your deck' })
  await decks.getByRole('button', { pressed: false }).filter({ hasText: /\d/ }).last().click()
  const loads = documentLoads(page)
  await button(page, 'Start game').click()
  return loads
}

test('a page the live engine refuses reloads once and starts the game there', async ({
  page,
}, info) => {
  await olderPage(page, 'until-reload')
  const loads = await startCommander(page)

  await expect(button(page, 'Keep hand')).toBeVisible({ timeout: 240_000 })
  expect(loads()).toBe(1)
  await expect(page).toHaveURL(/\/match\/commander/)
  await page.screenshot({ path: info.outputPath('after-reload-game.png') })
})

test('a page refused again after its reload offers one Reload page, which starts the game', async ({
  page,
}, info) => {
  await olderPage(page, 'until-marked')
  const loads = await startCommander(page)

  const refusal = page.getByRole('alert').filter({ hasText: 'Forge Web was updated' })
  await expect(refusal).toContainText('Reload the page to play', { timeout: 240_000 })
  await expect(button(page, 'Reload page')).toBeVisible()
  await expect(button(page, 'Retry in browser')).toHaveCount(0)
  // One automatic reload, then none: the refusal stays up.
  await page.waitForTimeout(3_000)
  expect(loads()).toBe(1)
  await page.screenshot({ path: info.outputPath('after-refusal.png') })

  // The player's reload reaches the live release and continues the start.
  await page.evaluate(() => sessionStorage.setItem('e2e:page', 'current'))
  await button(page, 'Reload page').click()
  await expect(button(page, 'Keep hand')).toBeVisible({ timeout: 240_000 })
  expect(loads()).toBe(2)
})
