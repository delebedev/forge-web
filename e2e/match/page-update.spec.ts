import { expect, test, type Page } from '@playwright/test'
import { stubCardArt } from '../support/card-art'

/**
 * An open page takes a new release at a move to another page. This needs the real history, router
 * and session storage of a browser together, and no engine or server.
 */

const countLoads = (page: Page) =>
  page.addInitScript(() =>
    sessionStorage.setItem('test:loads', String(Number(sessionStorage.getItem('test:loads')) + 1)),
  )
const loads = (page: Page) => page.evaluate(() => Number(sessionStorage.getItem('test:loads')))

test('a renderer crash without pagehide reports the match note on the next load', async ({
  page,
  context,
  browserName,
}) => {
  test.skip(browserName !== 'chromium', 'Crashing an individual renderer needs CDP')
  await context.route('**/api/**', (route) => route.fulfill({ status: 204 }))
  await context.route('**/browser-engine/release.json', (route) => route.abort())
  await page.goto('/play')
  await page.evaluate(async (moduleURL) => {
    const { liveMatchMarkers } = await import(moduleURL)
    window.addEventListener('pagehide', () => localStorage.setItem('test:pagehide', 'yes'))
    liveMatchMarkers.set(
      { attemptId: 'lost-note', matchId: 'lost-note', gameType: 'constructed' },
      {
        read: () => ({
          turn: 8,
          waitingOn: 'engine',
          workingOn: 'send',
          permanents: 19,
          peakPermanents: 40,
        }),
        subscribe: () => () => {},
      },
    )
  }, '/src/engine/runtime/browser-match-marker.ts')
  const cdp = await context.newCDPSession(page)
  const crashed = page.waitForEvent('crash')
  void cdp.send('Page.crash').catch(() => {})
  await crashed

  const next = await context.newPage()
  const report = next.waitForRequest('**/test-lost-note')
  await next.route('**/test-lost-note', (route) => route.fulfill({ status: 204 }))
  await next.addInitScript(() => {
    window.umami = {
      identify() {},
      track(name, data) {
        if (name === 'browser-lifecycle' && data?.['stage'] === 'lost') {
          void fetch('/test-lost-note', { method: 'POST', body: JSON.stringify(data) })
        }
      },
    }
  })
  await next.goto('/play')
  expect((await report).postDataJSON()).toMatchObject({
    stage: 'lost',
    pagehide: false,
    turn: 8,
    waiting_on: 'engine',
    working_on: 'send',
    permanents: 19,
    peak_permanents: 40,
    zoomed: false,
    page_age_ms: expect.any(Number),
    note_age_ms: expect.any(Number),
  })
  expect(await next.evaluate(() => localStorage.getItem('test:pagehide'))).toBeNull()
})

test('a move takes the new release once, on the chosen page, with history intact', async ({
  page,
}) => {
  await stubCardArt(page)
  await countLoads(page)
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

test('a deck that could not be saved keeps the page, and lets it go once saved', async ({
  page,
}) => {
  await stubCardArt(page)
  await countLoads(page)
  let saves = false
  await page.route(
    (url) => url.pathname.startsWith('/api/'),
    (route) => {
      const request = route.request()
      const { pathname } = new URL(request.url())
      if (pathname === '/api/auth/me') {
        return route.fulfill({ json: { playerId: 'deck-fixture', guest: false } })
      }
      if (pathname === '/api/decks' && request.method() === 'POST') {
        return saves
          ? route.fulfill({ json: { ...request.postDataJSON(), id: 'deck-1' } })
          : route.fulfill({ status: 503 })
      }
      return pathname === '/api/decks'
        ? route.fulfill({ json: [] })
        : route.fulfill({ status: 204 })
    },
  )
  await page.route('**/version.json', (route) => route.fulfill({ json: { revision: 'fffffff' } }))
  const main = page.getByRole('navigation', { name: 'Main navigation' })

  const check = page.waitForResponse('**/version.json')
  await page.goto('/decks')
  await (await check).finished()
  await page.getByText('New deck', { exact: true }).click()
  await page.getByRole('button', { name: 'Constructed', exact: true }).click()
  await page.getByRole('button', { name: 'New deck: deck actions', exact: true }).click()
  await page.getByRole('button', { name: 'Rename', exact: true }).click()
  await page.getByRole('textbox', { name: 'Deck name' }).fill('Kept deck')
  await page.getByRole('textbox', { name: 'Deck name' }).press('Enter')
  await expect(page.getByText('Not saved.')).toBeVisible()

  await main.getByRole('link', { name: 'Play', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Start game', exact: true })).toBeVisible()
  expect(await loads(page)).toBe(1)

  saves = true
  await main.getByRole('link', { name: 'Decks', exact: true }).click()
  await page.getByRole('button', { name: 'Open it', exact: true }).click()
  // Without card files the page shows a second Try again, for the cards.
  const notSaved = page.getByRole('alert').filter({ hasText: 'Not saved.' })
  await notSaved.getByRole('button', { name: 'Try again', exact: true }).click()
  await expect(notSaved).toHaveCount(0)
  await main.getByRole('link', { name: 'Play', exact: true }).click()
  await expect.poll(() => loads(page)).toBe(2)
})
