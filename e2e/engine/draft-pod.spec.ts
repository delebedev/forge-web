// Manual integration proof. The pod must stay connected from a partial turn through a real game.
import { expect, test, type Page } from '@playwright/test'
import { POD_SOCKET, PodStateSchema, type PodState } from '../../server/contract/pod-wire'
import { TABLE_SOCKET, TableEventSchema } from '../../server/contract/table-wire'
import { hideCardArt } from '../support/card-art'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })

function observe(page: Page) {
  let last: PodState | undefined
  let foreign = false
  let dealt: string[] | undefined
  page.on('websocket', (socket) => {
    const path = new URL(socket.url()).pathname
    if (path.startsWith(TABLE_SOCKET)) {
      socket.on('framereceived', ({ payload }) => {
        if (typeof payload === 'string') {
          const event = TableEventSchema.parse(JSON.parse(payload))
          if (event.type === 'deal') {
            dealt = event.players.map(({ deck }) => deck.list)
          }
        }
      })
    }
    if (!path.startsWith(POD_SOCKET)) {
      return
    }
    socket.on('framereceived', ({ payload }) => {
      last = PodStateSchema.parse(JSON.parse(String(payload)))
      if ((last.view && last.view.seat !== last.you) || (last.recovery && last.you !== last.host)) {
        foreign = true
      }
    })
  })
  return {
    state: () => last,
    deal: () => dealt,
    leaked: () => foreign,
    reload: async () => {
      const offer = last!.view
      last = undefined
      await page.reload()
      await expect.poll(() => last?.view).toEqual(offer)
    },
  }
}

async function pick(page: Page, number: number) {
  const draft = page.getByRole('region', { name: 'Shared draft' })
  await expect(draft.getByText('Pick ' + number, { exact: true })).toBeVisible()
  await expect(draft.getByText('Pick a card', { exact: true })).toBeVisible()
  await draft.locator('[data-card]').first().click()
}

test('separate Limited decks still open an ordinary table with preparation in place', async ({
  page,
}) => {
  await page.goto('/play/friends')
  await page.getByRole('radio', { name: /Limited/ }).click()
  await page.getByRole('radio', { name: /Bring separate decks/ }).click()
  await page.getByLabel('Your name').fill('Anne')
  await button(page, 'Open table').click()
  await expect(page).toHaveURL(/\/play\/table#/)
  await button(page, 'Choose: Your deck').click()
  await expect(button(page, 'Booster Draft')).toBeEnabled()
  await expect(button(page, 'Sealed')).toBeEnabled()
})

test('friends recover their own packs and play the decks they built', async ({
  page,
  browser,
  baseURL,
}) => {
  const context = await browser.newContext({ baseURL })
  try {
    const guest = await context.newPage()
    const hostPod = observe(page)
    const guestPod = observe(guest)
    const players = [page, guest]
    await Promise.all(players.map(hideCardArt))
    await page.goto('/play/friends')
    await page.getByRole('radio', { name: /Limited/ }).click()
    await page.getByLabel('Your name').fill('Anne')
    await button(page, 'Open draft pod').click()
    await button(page, 'Copy invite link').waitFor()
    await guest.goto(page.url())
    await button(guest, 'Change name').waitFor()
    await button(page, 'Move Anne from seat 1').click()
    await button(page, 'Swap with seat 3').click()
    await expect.poll(() => hostPod.state()?.you).toBe(2)
    await button(page, 'Start draft').click()
    await expect(page.getByRole('region', { name: 'Shared draft' })).toBeVisible({
      timeout: 90_000,
    })

    await pick(page, 1)
    await expect.poll(() => hostPod.state()?.view?.pool.length).toBe(1)
    await expect.poll(() => guestPod.state()?.view?.pack.length).toBe(14)
    await hostPod.reload()
    await guestPod.reload()
    const passed = [...guestPod.state()!.view!.pack]
    await pick(guest, 1)
    await expect.poll(() => guestPod.state()?.view?.turn).toBe(1)
    const chosen = guestPod.state()!.view!.pool[0]!
    expect(passed).toContain(chosen)
    passed.splice(passed.indexOf(chosen), 1)
    await expect.poll(() => hostPod.state()?.view?.pack).toEqual(passed)

    for (let turn = 1; turn < 42; turn++) {
      if (turn === 23) {
        await Promise.all(players.map((player) => button(player, 'Pick to sideboard').click()))
      }
      await Promise.all(players.map((player) => pick(player, 1 + (turn % 14))))
    }
    await Promise.all(
      players.map(async (player) => {
        const add = button(player, 'Add Forest').first()
        for (let land = 0; land < 17; land++) {
          await add.click()
        }
        await button(player, 'Use this deck').click()
        await expect(player.getByRole('heading', { name: 'Choose an opponent' })).toBeVisible()
      }),
    )
    const decks = [hostPod, guestPod].map((pod) => pod.state()!.deck!.list)
    await button(page, 'Challenge Player 2').click()
    await button(guest, 'Accept challenge from Anne').click()
    await Promise.all(
      players.map((player) => button(player, 'Keep hand').click({ timeout: 90_000 })),
    )
    // The lower draft seat hosts the game, even when someone else owns the pod.
    expect(guestPod.deal()).toEqual([decks[1], decks[0]])
    expect(hostPod.deal()).toBeUndefined()
    await button(page, 'Board options').click()
    await button(page, 'Concede').click()
    await button(page, 'Concede game').click()
    await expect(guest.getByRole('dialog', { name: 'Victory' })).toBeVisible()
    await Promise.all(players.map((player) => button(player, 'Back to draft pod').click()))
    for (const player of players) {
      await expect(player.getByRole('heading', { name: 'Choose an opponent' })).toBeVisible()
    }
    expect([hostPod, guestPod].map((pod) => pod.state()!.deck!.list)).toEqual(decks)
    expect(guestPod.leaked()).toBe(false)
  } finally {
    await context.close()
  }
})
