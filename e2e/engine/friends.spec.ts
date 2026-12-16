import { expect, test, type Page } from '@playwright/test'
import { decodeMessage } from '../../src/engine/wire/gre-proto'
import { FriendRoomSchema } from '../../server/contract/wire-schemas'
import { readPacket } from '../../src/features/friends/friend-link'
import { authenticateShell, handZone } from '../support/gre-test'
import { ENGINE_WORKER } from '../support/engine-worker'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })

async function paste(page: Page, list: string) {
  await button(page, 'Paste deck list').click()
  await page.getByRole('textbox', { name: 'Deck list' }).fill(list)
  await button(page, 'Check deck').click()
  await button(page, 'Import and select').click({ timeout: 90_000 })
  await expect(page.getByRole('dialog')).toHaveCount(0)
}

async function handIds(page: Page) {
  return page.evaluate(async () => {
    const path = '/src/engine/runtime/gre-store.ts'
    const { greStore } = await import(path)
    return greStore.hand.map((card: { grpId: number }) => card.grpId) as number[]
  })
}

async function gameObjectIds(frames: Uint8Array[]) {
  const ids = new Set<number>()
  for (const bytes of frames) {
    const wrapper = await decodeMessage('MatchServiceToClientMessage', bytes)
    for (const message of wrapper.greToClientEvent?.greToClientMessages ?? []) {
      for (const card of message.gameStateMessage?.gameObjects ?? []) {
        if (card.grpId) {
          ids.add(card.grpId)
        }
      }
    }
  }
  return ids
}

/**
 * The relay logs where the host's table was when it closed, from the close reason alone.
 * Records each socket's close by the page once: forwarding it makes the relay echo the close,
 * and the route reports that echo as a second page close unless the server side handles it.
 */
async function closeReasons(page: Page) {
  const closes: string[] = []
  await page.routeWebSocket(/\/api\/friends\/socket\//, (socket) => {
    const relay = socket.connectToServer()
    let closed = false
    socket.onClose((code, reason) => {
      if (!closed) {
        closed = true
        closes.push(`${code} ${reason}`)
        void relay.close({ code, reason })
      }
    })
    relay.onClose((code, reason) => {
      if (!closed) {
        closed = true
        void socket.close({ code, reason })
      }
    })
  })
  return closes
}

for (const entry of ['control', 'deck-box']) {
  const signedIn = entry === 'control'
  test(`the ${entry} entry exposes private tables on Home and Play when ${signedIn ? 'signed in' : 'signed out'}`, async ({
    page,
  }) => {
    if (signedIn) {
      await authenticateShell(page)
    }
    const invite = page.getByRole('link', { name: 'Invite a friend', exact: true })
    const setup = page.getByRole('heading', { name: 'Play with a friend' })
    await page.goto(`/?entry=${entry}`)
    if (entry === 'deck-box') {
      await expect(button(page, 'Play this deck')).toBeVisible()
    } else {
      await expect(page.getByRole('link', { name: 'Play a game', exact: true })).toBeVisible()
    }
    await invite.click()
    await expect(page).toHaveURL(/\/play\/friends$/)
    await expect(setup).toBeVisible()

    await page.goto(`/play/game?entry=${entry}`)
    await page
      .getByRole('navigation', { name: 'Main navigation' })
      .getByRole('link', { name: 'Invite a friend', exact: true })
      .click()
    await expect(page).toHaveURL(/\/play\/friends$/)
    await expect(setup).toBeVisible()
  })
}

// A solo game cannot catch crossed hands, lost prompts or mismatched results.
test('signed-out friends keep private hands through guest reload and agree to exchange decks', async ({
  page: host,
  browser,
  baseURL,
}) => {
  const guest = await browser.newPage({ baseURL })
  const workers: string[] = []
  const frames: Uint8Array[] = []
  guest.on('worker', (worker) => workers.push(worker.url()))
  guest.on('websocket', (socket) => {
    if (socket.url().includes('/api/friends/socket/')) {
      socket.on('framereceived', ({ payload }) => {
        if (typeof payload !== 'string') {
          const packet = readPacket(Uint8Array.from(payload).buffer)
          if ('kind' in packet && packet.kind === 'frame') {
            frames.push(packet.bytes)
          }
        }
      })
    }
  })
  const hostCloses = await closeReasons(host)
  try {
    await host.goto('/play/friends')
    await host.getByRole('button', { name: /^constructed$/i }).click()
    await expect(button(host, 'Saved decks')).toHaveCount(0)
    await paste(host, '60 Mountain')
    const created = host.waitForResponse((r) => r.url().endsWith('/api/friends/rooms'))
    await button(host, 'Create invite link').click()
    const { code } = FriendRoomSchema.parse(await (await created).json())
    await expect(button(host, 'Copy invite link')).toBeVisible()
    await guest.goto('/play/friend#' + code)
    await expect(button(guest, 'Join game')).toBeVisible()
    await expect(button(guest, 'Saved decks')).toHaveCount(0)
    await paste(guest, '60 Forest')
    await button(guest, 'Join game').click()
    const keepHost = button(host, 'Keep hand')
    const keepGuest = button(guest, 'Keep hand')
    await Promise.race([
      keepHost.waitFor({ timeout: 60_000 }),
      keepGuest.waitFor({ timeout: 60_000 }),
    ])
    const hostFirst = await keepHost.isVisible()
    if (hostFirst) {
      await keepHost.click()
    }
    await expect(keepGuest).toBeVisible()
    await expect(handZone(host)).toHaveCount(7)
    await expect(handZone(guest)).toHaveCount(7)
    const [hostCards, guestCards] = await Promise.all([handIds(host), handIds(guest)])
    await guest.reload()
    await expect(keepGuest).toBeVisible({ timeout: 30_000 })
    expect(await handIds(guest)).toEqual(guestCards)
    const received = await gameObjectIds(frames)
    expect(hostCards.every((id) => id > 0 && !received.has(id))).toBe(true)
    expect(guestCards.every((id) => id > 0 && received.has(id))).toBe(true)
    await keepGuest.click()
    if (!hostFirst) {
      await keepHost.click()
    }
    for (const page of [host, guest]) {
      await expect(page.locator('[data-board]')).toHaveAttribute('data-turn', '1')
    }
    await button(guest, 'Concede').click()
    await button(guest, 'Concede game').click()
    await expect(guest.getByRole('dialog', { name: 'Defeat' })).toBeVisible()
    await expect(host.getByRole('dialog', { name: 'Victory' })).toBeVisible()
    await guest.keyboard.press('Escape')
    await button(guest, 'Swap decks').click()
    await expect(host.getByText(/Your friend wants to swap decks/)).toBeVisible()
    await button(host, 'Accept swap').click()
    await expect(handZone(host).first()).toHaveAttribute('data-card', 'Forest', { timeout: 30_000 })
    await expect(handZone(guest).first()).toHaveAttribute('data-card', 'Mountain')
    expect(workers.filter((url) => ENGINE_WORKER.test(url))).toEqual([])
    await host.close()
    await expect(guest.getByText('Your friend left the game')).toBeVisible()
    expect(hostCloses).toEqual(['4000 playing close 2'])
  } finally {
    await guest.close()
  }
})

test('a host who leaves before the first game tells the relay it left from the lobby', async ({
  page: host,
  browser,
  baseURL,
}) => {
  const guest = await browser.newPage({ baseURL })
  const hostCloses = await closeReasons(host)
  try {
    await host.goto('/play/friends')
    const created = host.waitForResponse((r) => r.url().endsWith('/api/friends/rooms'))
    await button(host, 'Create invite link').click()
    const { code } = FriendRoomSchema.parse(await (await created).json())
    await guest.goto('/play/friend#' + code)
    await expect(button(guest, 'Join game')).toBeVisible()
    await expect(
      host.getByRole('heading', { name: 'Your friend is choosing a deck' }),
    ).toBeVisible()
    await button(host, 'Leave table').click()
    await expect(host.getByRole('heading', { name: 'You left the table' })).toBeVisible()
    await expect(guest.getByText('Your friend left the game')).toBeVisible()
    expect(hostCloses).toEqual(['4000 lobby left 0'])
  } finally {
    await guest.close()
  }
})
