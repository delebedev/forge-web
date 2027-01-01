import { expect, test, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { ActionType, ZoneType, type ZoneInfo } from '../../client/src/engine/generated/gre'
import type { TranscriptBundle } from '../../client/src/engine/replay/gre-transcript'
import { decodeMessage } from '../../client/src/engine/wire/gre-proto'
import { FORWARD_SOCKET, readForwardPacket } from '../../server/contract/forward-wire'
import { readTablePacket } from '../../client/src/features/table/table-link'
import { hideCardArt } from '../support/card-art'
import { signIn } from '../support/sign-in'
import { handZone } from '../support/gre-test'

const REPLAY_UPLOAD = /\/api\/browser-replays\//

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })

async function chooseDeck(page: Page, land: string) {
  await button(page, 'Choose: Your deck').click()
  await button(page, 'Import deck').click()
  await page.getByRole('textbox', { name: 'Paste your deck list' }).fill(`60 ${land}`)
  await button(page, 'Open').click()
  await button(page, 'Play').click({ timeout: 90_000 })
}

function readGuestFrames(guest: Page) {
  const frames: Uint8Array[] = []
  const receipts: number[] = []
  guest.on('websocket', (socket) => {
    if (new URL(socket.url()).pathname === FORWARD_SOCKET) {
      socket.on('framereceived', ({ payload }) => {
        if (typeof payload !== 'string') {
          const { data } = readForwardPacket(Uint8Array.from(payload))
          if (data[0] === 0) {
            return
          }
          const { packet } = readTablePacket(data.slice().buffer)
          if (packet.kind === 'frame') {
            frames.push(packet.bytes)
          } else if (packet.kind === 'receipt') {
            receipts.push(packet.answer)
          }
        }
      })
    }
  })
  return { frames, receipts }
}

async function expectPrivateHand(frames: readonly Uint8Array[], guestSeat: number) {
  const zones = new Map<number, ZoneInfo>()
  const guestHand = new Set<number>()
  const editions = new Set<number>()
  const leaked: number[] = []
  for (const bytes of frames) {
    const wrapper = await decodeMessage('MatchServiceToClientMessage', bytes)
    for (const { gameStateMessage } of wrapper.greToClientEvent?.greToClientMessages ?? []) {
      for (const zone of gameStateMessage?.zones ?? []) {
        zones.set(zone.zoneId ?? 0, zone)
      }
      for (const { grpId, instanceId, zoneId } of gameStateMessage?.gameObjects ?? []) {
        const zone = zones.get(zoneId ?? 0)
        if (grpId && zone?.type === ZoneType.Battlefield) {
          editions.add(grpId)
        }
        if (grpId && zone?.type === ZoneType.Hand && zone.ownerSeatId === guestSeat && instanceId) {
          guestHand.add(instanceId)
        }
        if (
          grpId &&
          (zone?.type === ZoneType.Hand || zone?.type === ZoneType.Library) &&
          zone.ownerSeatId !== guestSeat
        ) {
          leaked.push(grpId)
        }
      }
    }
  }
  // The guest's actual hand is in the same stream. An empty stream cannot pass.
  expect(guestHand.size).toBeGreaterThanOrEqual(7)
  expect(leaked).toEqual([])
  // Both Forests have the same rules name. The guest must see two printing IDs.
  expect(editions.size).toBe(2)
  for (const id of editions) {
    expect(id).toBeGreaterThanOrEqual(250_000_000)
    expect(id).toBeLessThan(300_000_000)
  }
}

/** Asks the server to stop, as a deployment does. The suite then starts it again. */
function restartServer() {
  const file = test.info().config.metadata['serverPid'] as string
  process.kill(Number(readFileSync(file, 'utf8')), 'SIGTERM')
}

// Only real pages, a worker and the relay together can prove each move reaches the other player
// without the relay also giving the guest the host's private cards.
test('two friends exchange moves over a server restart without exposing the host’s hand', async ({
  page: host,
  browser,
  baseURL,
}) => {
  test.setTimeout(180_000)
  const guestContext = await browser.newContext({ baseURL })
  // The first upload fails, and the game must not notice.
  let uploads = 0
  await host.route(REPLAY_UPLOAD, (route) => (uploads++ ? route.continue() : route.abort()))
  try {
    const guest = await guestContext.newPage()
    const { frames: guestFrames, receipts } = readGuestFrames(guest)
    const guestUploads: string[] = []
    guest.on('request', (request) => {
      if (REPLAY_UPLOAD.test(request.url())) {
        guestUploads.push(request.url())
      }
    })
    await Promise.all([hideCardArt(host), hideCardArt(guest)])
    await host.goto('/play/friends?format=constructed')
    await host.getByLabel('Your name').fill('Ann')
    await button(host, 'Open table').click()
    await host.waitForURL(/\/play\/table#/)
    await chooseDeck(host, 'Forest (NEO) 301')

    const invite = host.url()
    const secondHost = await host.context().newPage()
    await secondHost.goto(invite)
    await expect(secondHost.getByRole('heading', { name: 'This is your own table' })).toBeVisible()
    await secondHost.close()
    await guest.goto('/play/friends')
    const beforeJoin = guest.url()
    const field = guest.getByRole('textbox', { name: 'Join with an invite link' })
    const wrongOrigin = new URL(invite)
    wrongOrigin.hostname = 'another-site.invalid'
    await field.fill(wrongOrigin.href)
    await button(guest, 'Join table').click()
    await expect(guest.getByText('Paste a Forge invite link from this site.')).toBeVisible()
    await expect(guest).toHaveURL(beforeJoin)

    await field.fill(invite)
    await button(guest, 'Join table').click()
    await expect(guest).toHaveURL(invite)
    await button(guest, 'Change name in seat 2').click()
    await guest.getByLabel('Your name in seat 2').fill('Ben')
    await button(guest, 'Save name in seat 2').click()
    await chooseDeck(guest, 'Forest (UNH) 140')
    await button(guest, 'I’m ready, seat 2').click()

    // Browsing preserves both connections and the guest's readiness. A deal
    // must bring the guest to the board even from another page.
    const reconnects: string[] = []
    for (const player of [host, guest]) {
      player.on('websocket', (socket) => {
        if (new URL(socket.url()).pathname === FORWARD_SOCKET) {
          reconnects.push('reconnected')
        }
      })
      await player.getByRole('link', { name: 'Decks', exact: true }).click()
      await expect(button(player, 'Return to table')).toBeVisible()
    }
    const nav = host.getByRole('navigation', { name: 'Main navigation' })
    for (const name of ['Draft', 'Puzzles']) {
      await expect(nav.getByRole('link', { name })).toHaveAttribute('target', '_blank')
    }
    const login = host.getByRole('banner').getByRole('link', { name: 'Sign in' })
    await expect(login).toHaveAttribute('target', '_blank')
    // A second tab shares the cookie. Simulate returning to this tab in headless Chromium.
    await signIn(host, 'seated')
    await host.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
    await expect(button(host, 'Account')).toBeVisible()
    await host.goBack()
    await expect(button(host, 'Start game')).toBeEnabled()
    await host.goForward()
    await host.getByRole('link', { name: 'Play', exact: true }).click()
    await expect(button(host, 'Leave the table to start a solo game')).toBeDisabled()
    await button(host, 'Return to table').click()
    expect(host.url() === invite).toBe(true)
    await button(host, 'Start game').click()

    // Each player has a different hand, and the engine may ask either player first.
    const hostKeeps = button(host, 'Keep hand').click({ timeout: 120_000 })
    await button(guest, 'Keep hand').waitFor({ timeout: 90_000 })
    expect(reconnects).toEqual([])
    await expect(guest.getByRole('navigation', { name: 'Main navigation' })).toHaveCount(0)
    // The guest's open decision comes back with the table, and its answer still counts.
    const received = guestFrames.length
    restartServer()
    await expect.poll(() => guestFrames.length, { timeout: 30_000 }).toBeGreaterThan(received)
    await button(guest, 'Keep hand').click()
    await expect.poll(() => receipts.length).toBeGreaterThan(0)
    await hostKeeps
    await expect(handZone(host).and(host.locator('[data-card="Forest"]'))).toHaveCount(7)
    await expect(handZone(guest).and(guest.locator('[data-card="Forest"]'))).toHaveCount(7)

    // With these decks, once the land is played, default priority advances to the other player.
    await Promise.all(
      [
        { actor: host, observer: guest, region: 'Ann lands', land: 'Forest' },
        { actor: guest, observer: host, region: 'Ben lands', land: 'Forest' },
      ].map(async ({ actor, observer, region, land }) => {
        const played = observer
          .getByRole('region', { name: region, exact: true })
          .locator(`[data-card="${land}"]`)
        await expect(played).toHaveCount(0)
        await handZone(actor)
          .and(actor.locator(`[data-action-tuples~="${ActionType.Play}:0"]`))
          .first()
          .click({ timeout: 30_000 })
        await expect(played).toBeVisible({ timeout: 15_000 })
      }),
    )
    await expectPrivateHand(guestFrames, 2)

    await button(guest, 'Game menu').click()
    await expect(button(guest, 'Report a bug')).toBeVisible()
    await button(guest, 'Game menu').click()
    // The host's page alone stores the game: both people's answers, and neither name.
    const matchId = await guest.evaluate(() => window.__greState!()!.matchId)
    const operatorToken = test.info().config.metadata['operatorToken'] as string
    await expect(async () => {
      const stored = await host.request.get(`/api/operator/replays/${matchId}`, {
        headers: { Authorization: `Bearer ${operatorToken}` },
      })
      expect(stored.status()).toBe(200)
      const game = (await stored.json()) as TranscriptBundle
      expect(game.context?.people).toEqual([1, 2])
      const answers = game.events!.filter(({ direction }) => direction === 'inbound')
      expect(new Set(answers.map(({ seatId }) => seatId))).toEqual(new Set([1, 2]))
      expect(JSON.stringify(game)).not.toMatch(/\bAnn\b|\bBen\b/)
    }).toPass({ timeout: 60_000 })
    expect(uploads).toBeGreaterThan(1)
    expect(guestUploads).toEqual([])

    // Reopen the host after both players have made a move. The guest must receive a fresh
    // board for this game and the next land must resolve once.
    const land = (page: Page) =>
      handZone(page)
        .and(page.locator(`[data-action-tuples~="${ActionType.Play}:0"]`))
        .first()
    await expect
      .poll(async () => (await land(host).isVisible()) || (await land(guest).isVisible()))
      .toBe(true)
    const next = (await land(host).isVisible()) ? host : guest
    const before = guestFrames.length
    const previous = await handZone(guest).first().elementHandle()
    await host.goto('/play/friends')
    await button(host, 'Resume table').click()
    await expect.poll(() => guestFrames.length, { timeout: 60_000 }).toBeGreaterThan(before)
    await previous!.waitForElementState('hidden')
    await expect(land(next)).toBeVisible({ timeout: 30_000 })
    for (const player of [host, guest]) {
      await expect.poll(() => player.evaluate(() => window.__greState?.()?.matchId)).toBe(matchId)
    }
    await land(next).click()
    const other = next === guest ? host : guest
    const name = next === guest ? 'Ben lands' : 'Ann lands'
    await expect(
      other
        .getByRole('region', { name, exact: true })
        .getByRole('button', { name: 'Forest, 2 lands', exact: true }),
    ).toBeVisible({ timeout: 15_000 })
    await expectPrivateHand(guestFrames, 2)
  } finally {
    await guestContext.close()
  }
})
