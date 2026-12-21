import { expect, test, type Page } from '@playwright/test'
import { FriendRoomSchema } from '../../server/contract/wire-schemas'
import { handZone } from '../support/gre-test'
import { stubCardArt } from '../support/card-art'

/**
 * Embedded browsers and blocked site data leave `localStorage` null or throwing, and a full or
 * private-mode store throws on write. A player there still chooses a deck, changes the format and
 * starts a game, and keeps what they chose for the visit.
 */
type StorageFailure = 'blocked' | 'full'

function failStorage(page: Page, failure: StorageFailure): Promise<void> {
  return page.addInitScript((mode: StorageFailure) => {
    if (mode === 'blocked') {
      Object.defineProperty(window, 'localStorage', { configurable: true, get: () => null })
      Object.defineProperty(window, 'sessionStorage', {
        configurable: true,
        get: () => {
          throw new DOMException('Access is denied for this document.', 'SecurityError')
        },
      })
      return
    }
    Storage.prototype.setItem = () => {
      throw new DOMException('The quota has been exceeded.', 'QuotaExceededError')
    }
  }, failure)
}

function pageErrors(page: Page): string[] {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  return errors
}

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })

test.beforeEach(({ page }) => stubCardArt(page))

for (const failure of ['blocked', 'full'] as const) {
  test(`a guest with ${failure} storage chooses a starter deck and starts a game`, async ({
    page,
  }, info) => {
    const errors = pageErrors(page)
    await failStorage(page, failure)
    await page.goto('/play/game?traffic=smoke')
    const decks = page.getByRole('region', { name: 'Choose your deck' })
    await button(page, 'Constructed').click()
    await button(page, 'Commander').click()
    const starter = decks.getByRole('button', { pressed: false }).filter({ hasText: /\d/ }).last()
    const chosen = (await starter.getAttribute('aria-label'))!
    await starter.click()
    await expect(decks.getByRole('button', { name: chosen })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    await page.screenshot({ path: info.outputPath(`setup-${failure}.png`) })

    await button(page, 'Start game').click()
    await page.waitForURL(/\/match\/commander/)
    await expect(button(page, 'Keep hand')).toBeVisible({ timeout: 240_000 })
    await button(page, 'Keep hand').click()
    await expect(handZone(page).first()).toBeVisible()
    await page.screenshot({ path: info.outputPath(`game-${failure}.png`) })

    await page.getByRole('button', { name: /End Match/, exact: true }).click()
    await page.waitForURL(/\/play\/game/)
    await expect(decks.getByRole('button', { name: chosen })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(errors).toEqual([])
  })
}

test('a guest with blocked storage joins a friend invite and plays', async ({
  page: host,
  browser,
  baseURL,
}, info) => {
  const guest = await browser.newPage({ baseURL })
  const errors = pageErrors(guest)
  await stubCardArt(guest)
  await failStorage(guest, 'blocked')
  try {
    await host.goto('/play/friends')
    await host.getByRole('button', { name: /^constructed$/i }).click()
    await paste(host, '60 Mountain')
    const created = host.waitForResponse((r) => r.url().endsWith('/api/friends/rooms'))
    await button(host, 'Create invite link').click()
    const { code } = FriendRoomSchema.parse(await (await created).json())

    await guest.goto('/play/friend#' + code)
    await paste(guest, '60 Forest')
    await button(guest, 'Join game').click()
    // Forge asks one player at a time; whoever is asked first keeps first.
    const [keepHost, keepGuest] = [button(host, 'Keep hand'), button(guest, 'Keep hand')]
    await Promise.race([
      keepHost.waitFor({ timeout: 120_000 }),
      keepGuest.waitFor({ timeout: 120_000 }),
    ])
    for (const keep of (await keepHost.isVisible())
      ? [keepHost, keepGuest]
      : [keepGuest, keepHost]) {
      await keep.click()
    }
    for (const page of [host, guest]) {
      await expect(page.locator('[data-board]')).toHaveAttribute('data-turn', '1')
    }
    await guest.screenshot({ path: info.outputPath('friend-guest-blocked.png') })
    expect(errors).toEqual([])
  } finally {
    await guest.close()
  }
})

async function paste(page: Page, list: string) {
  await button(page, 'Paste deck list').click()
  await page.getByRole('textbox', { name: 'Deck list' }).fill(list)
  await button(page, 'Check deck').click()
  await button(page, 'Import and select').click({ timeout: 90_000 })
  await expect(page.getByRole('dialog')).toHaveCount(0)
}
