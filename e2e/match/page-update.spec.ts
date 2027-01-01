import { expect, test, type Page } from '@playwright/test'
import type { GreFrameSink } from '../../client/src/engine/runtime/gre-frame-source'
import type { BrowserEngineEvent } from '../../client/src/engine/worker/browser-match-source'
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

async function endPage(page: Page): Promise<boolean> {
  // Page.crash works on desktop macOS but did not signal on Linux CI.
  if (process.platform === 'darwin') {
    const cdp = await page.context().newCDPSession(page)
    const crashed = page.waitForEvent('crash')
    void cdp.send('Page.crash').catch(() => {})
    await crashed
    return true
  }
  await page.route('**/test-closed', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }),
  )
  await page.goto('/test-closed')
  return false
}

async function lossOnLoad(page: Page): Promise<unknown> {
  await page.route('**/test-lost-note', (route) => route.fulfill({ status: 204 }))
  await page.addInitScript(() => {
    window.umami = {
      identify() {},
      track(name, data) {
        if (name === 'browser-lifecycle' && data?.['stage'] === 'lost') {
          void fetch('/test-lost-note', { method: 'POST', body: JSON.stringify(data) })
        }
      },
    }
  })
  const report = page.waitForRequest('**/test-lost-note')
  await page.goto('/play')
  return (await report).postDataJSON()
}

test('the next page reports the live board’s last note', async ({ page, context, browserName }) => {
  test.skip(browserName !== 'chromium', 'This fixture uses Chromium phone controls and CDP')
  test.setTimeout(45_000)
  await context.route(
    (url) => url.pathname.startsWith('/api/'),
    (route) => route.fulfill({ status: 204 }),
  )
  await context.route('**/browser-engine/release.json', (route) => route.abort())
  await stubCardArt(page)
  await page.setViewportSize({ width: 852, height: 393 })
  await page.addInitScript(() => {
    // Use the phone's zoom control without needing a mobile browser or a physical device.
    Object.defineProperty(navigator, 'userAgentData', { value: { mobile: true, brands: [] } })
  })
  await page.goto('/play')
  const attempt = await page.evaluate(async () => {
    const sessionPath = '/src/engine/runtime/gre-session.ts'
    const framesPath = '/src/engine/testing/gre-test-frames.ts'
    const enumsPath = '/src/engine/generated/gre.ts'
    const { greSession } = await import(sessionPath)
    const { availableActions, fullGameState } = await import(framesPath)
    const { ActionType, GameObjectType, ZoneType } = await import(enumsPath)
    window.addEventListener('pagehide', () => localStorage.setItem('test:pagehide', 'yes'))
    // The real session starts, connects and renders authored frames rather than starting Forge.
    Object.defineProperty(greSession, 'browserEngineFactory', {
      value(onEvent: (event: BrowserEngineEvent) => void) {
        let active: 'advice' | null = null
        window.addEventListener('test:advice', () => {
          active = 'advice'
          onEvent({ event: 'command-start', at: performance.now() })
        })
        return {
          releaseId: 'authored-engine',
          activeOperation: () => active,
          fetchCardMeta: async () => new Map(),
          createMatch: async () => ({
            matchId: greSession.config.matchId,
            source: {
              isOpen: true,
              canSend: false,
              send() {},
              stop() {},
              start(sink: GreFrameSink) {
                sink.onOpen()
                for (const [turn, ids] of [
                  [7, [101, 102]],
                  [8, [101]],
                ] as const) {
                  sink.onBatch({
                    byteLength: 0,
                    messages: [
                      fullGameState(turn, {
                        turnInfo: { turnNumber: turn, activeSeat: 1, prioritySeat: 1 },
                        zones: [{ zoneId: 31, type: ZoneType.Battlefield, objectInstanceIds: ids }],
                        gameObjects: ids.map((instanceId) => ({
                          instanceId,
                          grpId: instanceId,
                          type: GameObjectType.Card,
                          zoneId: 31,
                          ownerSeatId: 1,
                          controllerSeatId: 1,
                        })),
                      }),
                      availableActions(turn, turn, [{ actionType: ActionType.Pass }]),
                    ],
                  })
                }
              },
            },
          }),
        }
      },
    })
    greSession.startBrowser({
      gameType: 'constructed',
      seat1Deck: '60 Forest',
      seat2Deck: '60 Mountain',
      seed: 42,
    })
    return greSession.config.attemptId as string
  })
  const note = () =>
    page.evaluate(
      (id) => JSON.parse(localStorage.getItem(`forge:gre:liveMatches:${id}`) ?? 'null')?.note,
      attempt,
    )
  const zoom = page.getByRole('button', { name: 'Zoom battlefield', exact: true })
  await zoom.click()
  await expect.poll(note).toMatchObject({ zoomed: true })
  await page.getByRole('button', { name: 'Reset battlefield zoom', exact: true }).click()
  await expect.poll(note).toMatchObject({ zoomed: false })
  await page.evaluate(() => window.dispatchEvent(new Event('test:advice')))
  await expect.poll(note).toMatchObject({ workingOn: 'advice' })
  await zoom.click()
  await expect.poll(note).toMatchObject({ zoomed: true })

  const crash = await endPage(page)
  const next = await context.newPage()
  expect(await lossOnLoad(next)).toMatchObject({
    stage: 'lost',
    pagehide: !crash,
    turn: 8,
    waiting_on: 'player',
    working_on: 'advice',
    permanents: 1,
    peak_permanents: 2,
    zoomed: true,
    page_age_ms: expect.any(Number),
    note_age_ms: expect.any(Number),
  })
  expect(await next.evaluate(() => localStorage.getItem('test:pagehide'))).toBe(
    crash ? null : 'yes',
  )
})

test('a table host note is not lost until the owned host lock is released', async ({
  page,
  context,
  browserName,
}) => {
  test.skip(browserName !== 'chromium', 'The renderer crash path needs CDP')
  await context.route(
    (url) => url.pathname.startsWith('/api/'),
    (route) => route.fulfill({ status: 204 }),
  )
  await context.route('**/browser-engine/release.json', (route) => route.abort())
  await page.goto('/play')
  await page.evaluate(async () => {
    const markerPath = '/src/engine/runtime/browser-match-marker.ts'
    const tablePath = '/src/features/table/owned-save.ts'
    const { liveMatchMarkers } = await import(markerPath)
    const { ownedHostLock } = await import(tablePath)
    await new Promise<void>((ready) => {
      void navigator.locks.request(ownedHostLock('fixture-code'), () => {
        liveMatchMarkers.set(
          {
            attemptId: 'fixture-host',
            matchId: 'fixture-journal',
            gameType: 'commander',
            tableRole: 'host',
            tableSize: 4,
            ownedHost: true,
          },
          { read: () => ({ turn: 6 }), subscribe: () => () => {} },
        )
        ready()
        return new Promise(() => {})
      })
    })
  })
  const observer = await context.newPage()
  await observer.goto('/play')
  expect(
    await observer.evaluate(async () => {
      const markerPath = '/src/engine/runtime/browser-match-marker.ts'
      const tablePath = '/src/features/table/owned-save.ts'
      const { liveMatchMarkers } = await import(markerPath)
      const { noLocalTableHost } = await import(tablePath)
      await liveMatchMarkers.reportLost({}, async () => undefined, undefined, noLocalTableHost)
      return liveMatchMarkers.read()
    }),
  ).toMatchObject([{ attemptId: 'fixture-host' }])
  await observer.close()

  const crash = await endPage(page)
  const next = await context.newPage()
  const event = await lossOnLoad(next)
  expect(event).toMatchObject({ table_role: 'host', table_size: 4, pagehide: !crash, turn: 6 })
  expect(JSON.stringify(event)).not.toContain('fixture-code')
  expect(JSON.stringify(event)).not.toContain('fixture-journal')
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
