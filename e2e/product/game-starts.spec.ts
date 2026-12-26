import { endMatch } from '../support/engine-match'
import type { Page } from '@playwright/test'
import { expect, test } from '../support/gre-test'
import { signIn } from '../support/sign-in'
import { mirrorDeck } from '../support/choose-deck'
import { localStart, saveKrenko } from './play-setup'

async function waitForLocalBoard(page: Page): Promise<void> {
  // A cold worker start can take most of a minute on CI; give the wait below room to run.
  test.setTimeout(180_000)
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const state = window.__greState?.()
          return Boolean(state?.connected && state.gsId > 0 && state.hand.length > 0)
        }),
      { timeout: 120_000 },
    )
    .toBe(true)
}

async function savedConfig(page: Page) {
  return page.evaluate(
    () =>
      JSON.parse(sessionStorage.getItem('forge:gre:lastMatchConfig') ?? '{}') as {
        seat1Deck?: string
        seat2Deck?: string
        deckId?: string
        matchId?: string
      },
  )
}

test('a player without an account plays from the landing page and uploads the replay', async ({
  page,
}) => {
  const guests: string[] = []
  page.on('request', (request) => {
    if (request.url().endsWith('/api/auth/guest')) {
      guests.push(request.url())
    }
  })
  const chunk = page.waitForResponse(
    (response) => /\/api\/browser-replays\/[^/]+\/chunks$/.test(new URL(response.url()).pathname),
    { timeout: 120_000 },
  )
  await page.goto('/')
  await page.getByRole('link', { name: 'Play a game', exact: true }).click()
  await expect(page.getByRole('region', { name: 'Choose your deck' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Sign in', exact: true })).toBeVisible()
  await localStart(page).click()
  await page.waitForURL(/\/match\/(?:commander|constructed)$/)
  await waitForLocalBoard(page)
  const upload = await chunk
  expect(upload.status()).toBe(200)
  expect(upload.request().headers()['x-device-id']).toBe(
    await page.evaluate(() => localStorage.getItem('forge.deviceId')),
  )
  // A first game with the deck setup offers counts as having played.
  await page.goto('/')
  await expect(page).toHaveURL(/\/play\/game$/)
  expect(guests).toEqual([])
  expect(await (await page.request.get('/api/auth/me')).json()).toMatchObject({ playerId: null })
})

test('lobby selects a ready-made deck and starts a mirrored game', async ({ page }) => {
  const journeyEvents = await captureJourneyEvents(page)
  await signIn(page, 'product')
  await page.goto('/play/game')
  await page.getByRole('button', { name: 'Constructed', exact: true }).click()
  await page.getByRole('button', { name: 'Green Stompy 60 cards' }).click()
  await mirrorDeck(page)
  await localStart(page).click()
  await page.waitForURL(/\/match\/(?:commander|constructed)$/)
  const body = await savedConfig(page)
  expect(body.seat1Deck).toContain('Llanowar Elves')
  expect(body.seat2Deck).toBe(body.seat1Deck)
  await expect(page.getByRole('region', { name: 'Battlefield', exact: true })).toBeVisible()
  await waitForLocalBoard(page)
  await expectReadinessPairedWithAttempt(journeyEvents)
  await endMatch(page)
  await expect(page.getByRole('region', { name: 'Choose your deck' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Commander', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
})

test('Commander selection waits for detail before launching the saved deck', async ({ page }) => {
  const { playerId } = await signIn(page, 'product')
  const deck = await saveKrenko(page, playerId, [{ cardName: 'Mountain', quantity: 99 }])
  await page.goto('/play/game')
  await page.getByRole('button', { name: 'Commander', exact: true }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Loading your decks' })).toBeHidden({
    timeout: 20_000,
  })
  let releaseDeckDetail = () => {}
  const deckDetailGate = new Promise<void>((resolve) => {
    releaseDeckDetail = resolve
  })
  await page.route(`**/api/decks/${deck.id}`, async (route) => {
    await deckDetailGate
    await route.continue()
  })
  const browserStart = localStart(page)
  await expect(browserStart).toBeEnabled()
  await page.getByRole('button', { name: `${deck.name} 100 cards`, exact: true }).click()
  await expect(browserStart).toBeDisabled()
  releaseDeckDetail()
  await expect(page.getByRole('group', { name: 'Opponent' }).getByRole('heading')).toHaveText(
    'A random deck',
  )
  await localStart(page).click()
  await page.waitForURL(/\/match\/(?:commander|constructed)$/)
  expect((await savedConfig(page)).seat2Deck).toContain('[Commander]')
  await waitForLocalBoard(page)
  await expect(page.getByRole('region', { name: 'Battlefield', exact: true })).toContainText('40')
  expect((await savedConfig(page)).deckId).toBe(deck.id)
  // This copy sends no reports, and says so without leaving the match.
  await page.getByRole('button', { name: 'Report a bug', exact: true }).click()
  const feedback = page.getByRole('dialog', { name: 'Feedback' })
  await expect(feedback).toContainText('This copy does not send reports')
  await page.keyboard.press('Escape')
  await expect(feedback).toBeHidden()
})

test('return to game resumes a local match and stays hidden after leaving', async ({ page }) => {
  await signIn(page, 'product')
  await page.goto('/play/game')
  await page.getByRole('button', { name: 'Atraxa - Counter Growth 100 cards', exact: true }).click()
  await localStart(page).click()
  await page.waitForURL(/\/match\/(?:commander|constructed)$/)
  await waitForLocalBoard(page)
  const { matchId } = await savedConfig(page)
  expect(matchId).toBeTruthy()
  await page.goBack()
  await page.getByRole('link', { name: 'Return to game' }).click()
  await expect(page).toHaveURL(/\/match\/commander$/)
  await waitForLocalBoard(page)
  expect((await savedConfig(page)).matchId).toBe(matchId)
  await endMatch(page)
  await expect(page.getByRole('link', { name: 'Return to game' })).toHaveCount(0)
  await page.getByRole('link', { name: 'Forge Web home' }).click()
  await expect(page.getByRole('region', { name: 'Choose your deck' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Return to game' })).toHaveCount(0)
})

/** Record Umami journey events so a launch can assert its lifecycle telemetry. */
async function captureJourneyEvents(page: Page) {
  await page.addInitScript(() => {
    const events: { event: string; props: Record<string, unknown> }[] = []
    Object.assign(window, {
      journeyEvents: events,
      umami: {
        identify: () => undefined,
        track: (event: string, props: Record<string, unknown>) => {
          events.push({ event, props })
        },
      },
    })
  })
  return () =>
    page.evaluate(
      () =>
        (
          window as unknown as {
            journeyEvents: { event: string; props: Record<string, unknown> }[]
          }
        ).journeyEvents,
    )
}

/** Engine readiness is reported once, paired with the attempt that launched it. */
async function expectReadinessPairedWithAttempt(
  events: () => Promise<{ event: string; props: Record<string, unknown> }[]>,
) {
  const started = (rows: { event: string; props: Record<string, unknown> }[]) =>
    rows.filter(
      (row) => row.event === 'browser-lifecycle' && row.props['stage'] === 'match-started',
    )
  await expect.poll(async () => started(await events()).length).toBe(1)
  const rows = await events()
  const ready = started(rows)[0]!
  expect(ready.props['duration_ms']).toEqual(expect.any(Number))
  expect(ready.props['duration_ms']).toBeGreaterThanOrEqual(0)
  expect(
    rows.filter(
      (row) =>
        row.event === 'browser-lifecycle' &&
        row.props['stage'] === 'attempt' &&
        row.props['attempt_id'] === ready.props['attempt_id'],
    ),
  ).toHaveLength(1)
}
