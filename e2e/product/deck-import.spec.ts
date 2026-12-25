import { expect, test, type Page } from '@playwright/test'
import { authenticateShell, checkDeck } from '../support/gre-test'
import { uniqueEmail } from '../support/sign-in'

const LOGIN_CODE = '123456'
// The first decklist check starts the browser engine.
const ENGINE_START_MS = 60_000

async function login(page: Page, email = uniqueEmail('playwright-deck-import')) {
  await page.goto('/login')
  await page.getByTestId('auth-email').fill(email)
  await page.getByTestId('auth-start').click()
  await expect(page.getByTestId('auth-code')).toBeVisible()
  await page.getByTestId('auth-code').fill(LOGIN_CODE)
  await page.getByTestId('auth-verify').click()
  await expect(page).toHaveURL(/\/play\/game/)
}

async function openImportDialog(page: Page) {
  await page.goto('/decks')
  await page.getByRole('button', { name: 'Import' }).click()
  await expect(page.getByRole('dialog', { name: 'Import a deck' })).toBeVisible()
}

test('a pasted list survives the session resolving after the dialog opens', async ({ page }) => {
  await authenticateShell(page)
  let resolveSession!: () => void
  const sessionHeld = new Promise<void>((resolve) => (resolveSession = resolve))
  await page.route('**/api/auth/me', async (route) => {
    await sessionHeld
    await route.continue()
  })
  await page.goto('/play/game')
  await page.getByRole('button', { name: 'Import a deck', exact: true }).click()
  const deckList = page.getByRole('textbox', { name: 'Deck list', exact: true })
  await deckList.fill('60 Forest')
  // The library loads only once the session names the account, after any remount.
  const library = page.waitForResponse((response) => response.url().includes('/api/decks?'))
  resolveSession()
  await library
  await expect(deckList).toHaveValue('60 Forest')
})

test('an unresolved card keeps the dialog open with a way forward', async ({ page }) => {
  await login(page)
  await openImportDialog(page)

  await page.getByRole('textbox', { name: 'Deck list' }).fill('4 Not A Real Card At All')
  await checkDeck(page)

  const unresolved = page.getByRole('alert').filter({ hasText: 'One card wasn’t found' })
  await expect(unresolved).toContainText('Not A Real Card At All', { timeout: ENGINE_START_MS })
  await expect(unresolved).toContainText('No close match')
  // Still on the paste screen — no resolved-preview or editor to open from.
  await expect(page.getByRole('button', { name: 'Open in Editor' })).toHaveCount(0)
  await expect(page.getByRole('textbox', { name: 'Deck list' })).toBeVisible()

  // Leaving out the only line empties the list and closes the panel.
  await page.getByRole('button', { name: 'Continue without it' }).click()
  await expect(page.getByRole('textbox', { name: 'Deck list' })).toHaveValue('')
  await expect(unresolved).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Check deck' })).toBeDisabled()
})

test('a mistyped card takes its suggestion and an unknown card is left out', async ({
  page,
}, info) => {
  await captureAnalytics(page)
  await login(page)
  await openImportDialog(page)
  await page.setViewportSize({ width: 1280, height: 900 })

  const deckList = page.getByRole('textbox', { name: 'Deck list' })
  await deckList.fill(
    [
      '4 Lightnig Bolt (M10) 146',
      '4 Lim-Dul the Necromancer',
      '4 Kolaghan`s Command # removal',
      '48 Mountain',
      '2 Not A Real Card At All',
    ].join('\n'),
  )
  await checkDeck(page)

  const unresolved = page.getByRole('alert').filter({ hasText: 'cards weren’t found' })
  await expect(unresolved).toContainText('2 cards weren’t found', { timeout: ENGINE_START_MS })
  await expect(unresolved).toContainText('Did you mean Lightning Bolt?')
  await page.getByRole('dialog').screenshot({ path: info.outputPath('unresolved-names.png') })

  await page.getByRole('button', { name: 'Use Lightning Bolt' }).click()
  await expect(deckList).toHaveValue(/^4 Lightning Bolt \(M10\) 146$/m)
  await expect(page.getByRole('alert').filter({ hasText: 'One card wasn’t found' })).toContainText(
    'Not A Real Card At All',
    { timeout: ENGINE_START_MS },
  )

  await page.getByRole('button', { name: 'Continue without it' }).click()
  await expect(
    page.getByText('Left out a card that was not found: Not A Real Card At All'),
  ).toBeVisible({
    timeout: ENGINE_START_MS,
  })
  const preview = page.getByRole('dialog')
  await expect(preview).toContainText('Lightning Bolt')
  await expect(preview).toContainText('Lim-Dûl the Necromancer')
  await expect(preview).toContainText("Kolaghan's Command")
  await preview.screenshot({ path: info.outputPath('left-out.png') })

  await page.getByPlaceholder('Deck name...').fill('Recovered deck')
  await page.getByRole('button', { name: 'Open in Editor' }).click()
  await expect
    .poll(async () => (await analyticsEvents(page)).map(({ name }) => name))
    .toContain('deck-paste')
  const events = (await analyticsEvents(page)).filter(({ name }) => name.startsWith('deck-'))
  // The panel's rechecks are not new rejections; each recovery is its own event.
  expect(events.map(({ name }) => name)).toEqual([
    'deck-import-opened',
    'deck-import-rejected',
    'deck-import-unresolved',
    'deck-import-unresolved',
    'deck-paste',
  ])
  expect(events[1]?.data).toMatchObject({ unresolved_close_match: 1, unresolved_other: 1 })
  expect(events[2]?.data).toMatchObject({ action: 'suggestion', kind_close_match: 1 })
  expect(events[3]?.data).toMatchObject({ action: 'without', kind_other: 1 })
  expect(events[4]?.data).toMatchObject({ suggestionsAccepted: 1, namesLeftOut: 1 })
  // Telemetry never carries card names.
  expect(JSON.stringify(events)).not.toMatch(/Lightn|Real Card/)
})

/** Replaces the analytics tracker with a recorder the test can read. */
async function captureAnalytics(page: Page) {
  await page.addInitScript(() => {
    const events: { name: string; data?: unknown }[] = []
    Object.defineProperty(window, 'umami', {
      configurable: false,
      value: {
        track: (name: string, data?: unknown) => {
          events.push({ name, data })
        },
        identify: () => undefined,
      },
    })
    Object.assign(window, { analyticsEvents: events })
  })
}

async function analyticsEvents(page: Page) {
  return page.evaluate(
    () =>
      (window as unknown as { analyticsEvents: { name: string; data?: Record<string, unknown> }[] })
        .analyticsEvents,
  )
}

test('commander choices come from the card index and the engine rejects an ineligible commander', async ({
  page,
}, info) => {
  await login(page)
  await openImportDialog(page)

  await page
    .getByRole('textbox', { name: 'Deck list' })
    .fill('98 Swamp\n1 Bloodthirsty Conqueror\n1 Sheoldred, the Apocalypse')
  await checkDeck(page)
  const commander = page.getByRole('combobox', { name: 'Commander (optional)' })
  await expect(commander.getByRole('option')).toHaveText(
    ['No commander', 'Sheoldred, the Apocalypse'],
    { timeout: ENGINE_START_MS },
  )

  await page.getByRole('button', { name: 'Back' }).click()
  await page
    .getByRole('textbox', { name: 'Deck list' })
    .fill('Commander\n1 Bloodthirsty Conqueror\nDeck\n99 Swamp')
  await checkDeck(page)
  await expect(page.getByRole('alert')).toContainText("Bloodthirsty Conqueror can't be a commander")
  await expect(page.getByRole('button', { name: 'Open in Editor' })).toHaveCount(0)
  await page.getByRole('dialog').screenshot({ path: info.outputPath('commander-rejected.png') })
})

test('a validation result after Back cannot open the editor', async ({ page }) => {
  // Hold the engine's validation command so Back lands while it is in flight.
  await page.addInitScript(() => {
    const send = Worker.prototype.postMessage
    const held: (() => void)[] = []
    Object.assign(window, { releaseDeckValidation: () => held.splice(0).forEach((run) => run()) })
    Worker.prototype.postMessage = function (this: Worker, message: unknown, ...rest: never[]) {
      const command = message as { type?: string; id?: number; import?: boolean } | null
      if (command?.type === 'decklist' && command.import === false) {
        Object.assign(window, { deckValidationHeld: true })
        held.push(() => {
          this.addEventListener('message', ({ data }: MessageEvent) => {
            const reply = data as { event?: string; data?: { id?: number } } | null
            if (reply?.event === 'reply' && reply.data?.id === command.id) {
              Object.assign(window, { deckValidationReplied: true })
            }
          })
          send.call(this, message, ...rest)
        })
        return
      }
      send.call(this, message, ...rest)
    }
  })
  await login(page)
  await openImportDialog(page)

  await page.getByRole('textbox', { name: 'Deck list' }).fill('60 Mountain')
  await checkDeck(page)
  await page
    .getByRole('textbox', { name: 'Deck name' })
    .fill('Old name', { timeout: ENGINE_START_MS })

  await page.getByRole('button', { name: 'Open in Editor' }).click()
  await page.waitForFunction(() => 'deckValidationHeld' in window)
  await page.getByRole('button', { name: 'Back' }).click()
  await page.evaluate(() =>
    (window as unknown as { releaseDeckValidation: () => void }).releaseDeckValidation(),
  )
  await page.waitForFunction(() => 'deckValidationReplied' in window, null, { timeout: 10_000 })
  // Let the page handle the reply and render before checking that nothing opened.
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  )

  await expect(page.getByRole('textbox', { name: 'Deck list' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Create', exact: true })).toHaveCount(0)
})

test('an explicit commander exception reaches the editor and retains its command zone', async ({
  page,
}) => {
  await login(page)
  await openImportDialog(page)

  await page
    .getByRole('textbox', { name: 'Deck list' })
    .fill('Deck\n99 Island\nCommander\n1 Teferi, Temporal Archmage')
  await checkDeck(page)

  await expect(page.getByText('Commander: Teferi, Temporal Archmage')).toBeVisible({
    timeout: ENGINE_START_MS,
  })
  await page.getByPlaceholder('Deck name...').fill('Marked commander')
  await page.getByRole('button', { name: 'Open in Editor' }).click()
  await expect(page.getByRole('article', { name: 'Teferi, Temporal Archmage' })).toBeVisible()
})
