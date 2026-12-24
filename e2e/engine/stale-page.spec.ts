import { expect, test, type Page } from '@playwright/test'
import { stubCardArt } from '../support/card-art'

/**
 * A tab can hold a page from an older release for days (a phone restores it from cache, or the
 * player goes back to it), while the engine files come from the live release. When the page's
 * release check misses that, the live worker refuses the page's start. The page then reloads onto
 * the live release once and continues the start there. gre-session.test.ts covers a page that is
 * refused again.
 */

/**
 * Makes this page speak the protocol before the live worker's, as a page from an older release
 * does, until it reloads for a start.
 */
function olderPage(page: Page): Promise<void> {
  return page.addInitScript(() => {
    if (sessionStorage.getItem('forge:release:startReloadFrom')) {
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
  })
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
  await decks
    .getByRole('button', { name: /100 cards$/, pressed: false })
    .last()
    .click()
  const loads = documentLoads(page)
  await button(page, 'Start game').click()
  return loads
}

test('a page the live engine refuses reloads once and starts the game there', async ({
  page,
}, info) => {
  await olderPage(page)
  const loads = await startCommander(page)

  await expect(button(page, 'Keep hand')).toBeVisible({ timeout: 240_000 })
  expect(loads()).toBe(1)
  await expect(page).toHaveURL(/\/match\/commander/)
  await page.screenshot({ path: info.outputPath('after-reload-game.png') })
})
