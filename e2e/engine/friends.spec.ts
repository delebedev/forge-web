import { expect, test, type Browser, type Page } from '@playwright/test'
import { decodeMessage } from '../../client/src/engine/wire/gre-proto'
import { FriendRoomSchema } from '../../server/contract/wire-schemas'
import { ZoneType } from '../../client/src/engine/generated/gre'
import { readPacket } from '../../client/src/features/friends/friend-link'
import { readTablePacket } from '../../client/src/features/table/table-link'
import { handZone } from '../support/gre-test'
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

// Rooms of pages from before tables had a lobby; goes with them.
test(
  'signed-out friends keep private hands through guest reload and agree to exchange decks',
  { tag: '@nightly' },
  async ({ page: host, browser, baseURL }) => {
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
      // Where a page from before tables had a lobby hosts its room.
      await host.goto('/play/friend')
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
      await button(guest, 'Board options').click()
      await button(guest, 'Concede').click()
      await button(guest, 'Concede game').click()
      await expect(guest.getByRole('dialog', { name: 'Defeat' })).toBeVisible()
      await expect(host.getByRole('dialog', { name: 'Victory' })).toBeVisible()
      await guest.keyboard.press('Escape')
      await button(guest, 'Swap decks').click()
      await expect(host.getByText(/Your friend wants to swap decks/)).toBeVisible()
      await button(host, 'Accept swap').click()
      await expect(handZone(host).first()).toHaveAttribute('data-card', 'Forest', {
        timeout: 30_000,
      })
      await expect(handZone(guest).first()).toHaveAttribute('data-card', 'Mountain')
      expect(workers.filter((url) => ENGINE_WORKER.test(url))).toEqual([])
      await host.close()
      await expect(guest.getByText('Your friend left the game')).toBeVisible()
      expect(hostCloses).toEqual(['4000 playing close 2'])
    } finally {
      await guest.close()
    }
  },
)

/** Cards in somebody else's hand or library whose name these frames gave away. */
async function othersCards(player: number, frames: readonly Uint8Array[]) {
  const zones = new Map<number, { type?: number; ownerSeatId?: number }>()
  const known: number[] = []
  for (const bytes of frames) {
    const wrapper = await decodeMessage('MatchServiceToClientMessage', bytes)
    for (const { gameStateMessage } of wrapper.greToClientEvent?.greToClientMessages ?? []) {
      for (const zone of gameStateMessage?.zones ?? []) {
        zones.set(zone.zoneId ?? 0, zone)
      }
      for (const { grpId, zoneId } of gameStateMessage?.gameObjects ?? []) {
        const zone = zones.get(zoneId ?? 0)
        const hidden = zone?.type === ZoneType.Hand || zone?.type === ZoneType.Library
        if (grpId && hidden && zone.ownerSeatId !== player) {
          known.push(grpId)
        }
      }
    }
  }
  return known
}

/** One person in their own browser, with every game frame the relay sent them. */
async function person(browser: Browser, baseURL: string | undefined) {
  const page = await browser.newPage({ baseURL })
  const frames: Uint8Array[] = []
  page.on('websocket', (socket) => {
    if (socket.url().includes('/api/friends/socket/table/')) {
      socket.on('framereceived', ({ payload }) => {
        if (typeof payload !== 'string') {
          const { packet } = readTablePacket(Uint8Array.from(payload).buffer)
          if (packet.kind === 'frame') {
            frames.push(packet.bytes)
          }
        }
      })
    }
  })
  return { page, frames }
}

const board = (page: Page) => page.locator('[data-board]')
async function option(page: Page, name: string, confirm: string) {
  await button(page, 'Board options').click()
  await button(page, name).click()
  await button(page, confirm).click()
}

// Only real pages, a relay and an engine together can cross hands or seats, or lose a prompt.
test('four friends gather at a table, play, and learn who won', async ({ browser, baseURL }) => {
  test.setTimeout(180_000)
  const people = await Promise.all([1, 2, 3, 4].map(() => person(browser, baseURL)))
  const pages = people.map(({ page }) => page)
  const [ann, ben, cat, dan] = pages as [Page, Page, Page, Page]
  // Commanders too dear to cast, so that a turn is a land and a pass.
  const decks = [
    ['Ann', 'Krenko, Mob Boss', 'Mountain'],
    ['Ben', 'Omnath, Locus of Mana', 'Forest'],
    ['Cat', 'Talrand, Sky Summoner', 'Island'],
    ['Dan', 'Heliod, God of the Sun', 'Plains'],
  ] as const
  try {
    await ann.goto('/play/friends')
    await ann.getByLabel('Your name').fill('Ann')
    await button(ann, 'Open table').click()
    await ann.waitForURL(/\/play\/table#/)
    for (const [index, [name, commander, land]] of decks.entries()) {
      const page = pages[index]!
      const seat = index + 1
      if (index) {
        await page.goto(ann.url())
        await button(page, `Change name in seat ${seat}`).click()
        await page.getByLabel(`Your name in seat ${seat}`).fill(name)
        await button(page, `Save name in seat ${seat}`).click()
      }
      await button(page, `Paste deck list for seat ${seat}`).click()
      const list = `Commander\n1 ${commander}\n\nDeck\n99 ${land}`
      await page.getByRole('textbox', { name: 'Deck list' }).fill(list)
      await button(page, 'Check deck').click()
      await button(page, 'Import and select').click({ timeout: 90_000 })
      if (index) {
        await button(page, `I’m ready, seat ${seat}`).click()
      }
    }
    for (const page of pages) {
      await expect(page.getByRole('region', { name: 'Seat 4' })).toContainText('Dan')
    }
    await button(ann, 'Start game').click()
    // Hands are asked about one after another.
    await Promise.all(pages.map((page) => button(page, 'Keep hand').click({ timeout: 90_000 })))

    await expect(board(ann)).toHaveAttribute('data-turn', '1')
    for (let turn = 1; turn <= 4; turn++) {
      const lands = pages.map((page) =>
        handZone(page).and(page.locator('[data-action-tuples~="3:0"]')).first(),
      )
      const active = async () =>
        (await Promise.all(lands.map((land) => land.isVisible()))).indexOf(true)
      await expect.poll(active, { timeout: 15_000 }).toBeGreaterThan(-1)
      await lands[await active()]!.click()
      // With nothing left to do, the turn passes by itself.
      await expect(board(ann)).toHaveAttribute('data-turn', String(turn + 1), { timeout: 15_000 })
    }

    const hand = await handIds(cat)
    await cat.reload()
    await expect(board(cat)).toHaveAttribute('data-turn', '5', { timeout: 30_000 })
    expect(await handIds(cat)).toEqual(hand)

    await option(dan, 'Leave table', 'Leave table')
    await option(cat, 'Concede', 'Concede game')
    await expect(cat.getByRole('dialog', { name: 'Defeat' })).toHaveCount(0)
    await option(ann, 'Concede', 'Concede game')
    await expect(ben.getByRole('dialog', { name: 'Victory' })).toBeVisible()
    for (const page of [ann, cat]) {
      await expect(page.getByRole('dialog', { name: 'Defeat' })).toContainText('Ben won')
    }
    for (const page of [ann, ben, cat]) {
      await button(page, 'Back to the table').click()
      await expect(page.getByText('Ben won the last game.')).toBeVisible()
    }
    for (const [index, { frames }] of people.slice(1).entries()) {
      expect(frames.length).toBeGreaterThan(0)
      expect(await othersCards(index + 2, frames)).toEqual([])
    }
    await button(ann, 'Close table').click()
    await ann.getByRole('dialog').getByRole('button', { name: 'Close table' }).click()
    await expect(ben.getByRole('heading', { name: 'The host left' })).toBeVisible()
  } finally {
    await Promise.all(pages.map((page) => page.close()))
  }
})
