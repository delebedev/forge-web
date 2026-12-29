import { expect, test, type Page } from '@playwright/test'
import { stubCardArt } from '../support/card-art'

/**
 * An open page takes a new release at a move to another page. This needs the real history, router
 * and session storage of a browser together, and no engine or server.
 */

const loads = (page: Page) => page.evaluate(() => Number(sessionStorage.getItem('test:loads')))

test('a move takes the new release once, on the chosen page, with history intact', async ({
  page,
}) => {
  await stubCardArt(page)
  await page.addInitScript(() =>
    sessionStorage.setItem('test:loads', String(Number(sessionStorage.getItem('test:loads')) + 1)),
  )
  await page.route(
    (url) => url.pathname.startsWith('/api/'),
    (route) => route.fulfill({ status: 204 }),
  )
  // The live release always differs from this page's, also after the reload.
  await page.route('**/version.json', (route) => route.fulfill({ json: { revision: 'fffffff' } }))

  const checked = () => page.waitForResponse('**/version.json')
  let check = checked()
  await page.goto('/play/game?format=constructed')
  await (await check).finished()
  await expect(page.getByRole('button', { name: 'Start game', exact: true })).toBeVisible()
  expect(await loads(page)).toBe(1)

  check = checked()
  await page
    .getByRole('navigation', { name: 'Main navigation' })
    .getByRole('link', { name: 'Decks', exact: true })
    .click()
  await expect.poll(() => loads(page)).toBe(2)
  await expect(page).toHaveURL(/\/decks$/)
  await (await check).finished()

  // Still on the old revision: it does not try again for the same release.
  await page.goBack()
  await expect(page).toHaveURL(/\/play\/game\?format=constructed$/)
  await expect(page.getByRole('button', { name: 'Start game', exact: true })).toBeVisible()
  await page.goForward()
  await expect(page).toHaveURL(/\/decks$/)
  expect(await loads(page)).toBe(2)
})
