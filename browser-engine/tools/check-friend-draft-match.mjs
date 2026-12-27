import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright'

const baseURL = process.env['DRAFT_MATCH_TEST_URL'] ?? 'http://127.0.0.1:45926'
const localTls = process.env['DRAFT_MATCH_TEST_LAN_TLS'] === '1'
const button = (page, name) => page.getByRole('button', { name, exact: true })

async function json(response) {
  assert.ok(response.ok(), `${response.status()}: ${await response.text()}`)
  return response.json()
}

function counts(text) {
  const [main, side] = text.split('[Sideboard]')
  const count = (part = '') =>
    [...part.matchAll(/^(\d+) /gm)].reduce((sum, row) => sum + Number(row[1]), 0)
  return [count(main), count(side)]
}

const browser = await chromium.launch({ channel: 'chrome' })
const sessions = await Promise.all(
  [1, 2].map(() =>
    browser.newContext({
      baseURL,
      ignoreHTTPSErrors: localTls,
      viewport: { width: 1260, height: 940 },
    }),
  ),
)
const [host, guest] = sessions
const endpoint = '/api/friend-drafts'
let roomPath
try {
  const { code } = await json(
    await host.request.post(endpoint, {
      data: { name: 'Draft match test host', seats: 2, packSets: ['2ED', 'ARN', 'ATQ'] },
    }),
  )
  roomPath = `${endpoint}/${code}`
  await json(
    await guest.request.post(roomPath + '/join', { data: { name: 'Draft match test guest' } }),
  )
  await json(await host.request.post(roomPath + '/start', { data: { fillWithBots: false } }))
  for (let turn = 0; turn < 31; turn++) {
    const views = await Promise.all(
      sessions.map(async (session) => json(await session.request.get(roomPath))),
    )
    await Promise.all(
      views.map(async ({ draft }, index) => {
        assert.equal(draft.turn, turn)
        await json(
          await sessions[index].request.post(roomPath + '/pick', {
            data: { turn, packId: draft.packId, card: draft.pack[0], sideboard: turn >= 23 },
          }),
        )
      }),
    )
  }

  const [hostPage, guestPage] = await Promise.all(
    sessions.map(async (context) => {
      await context.route('**/*', (route) =>
        new URL(route.request().url()).origin === baseURL ? route.continue() : route.abort(),
      )
      const page = await context.newPage()
      await page.goto('/play/limited?mode=draft&friends=1&table=' + code)
      page.setDefaultTimeout(20_000)
      await page.getByRole('button', { name: /^Fill with lands/ }).click()
      return page
    }),
  )
  console.log('Both players finished drafting and built 40-card lists.')
  const downloaded = guestPage.waitForEvent('download')
  await button(guestPage, 'Download .txt').click()
  const exported = await readFile(await (await downloaded).path(), 'utf8')

  let deal
  hostPage.on('websocket', (socket) => {
    if (!socket.url().includes('/api/friends/socket/table/')) {
      return
    }
    socket.on('socketerror', (error) => console.error('Test relay socket:', error))
    socket.on('framereceived', ({ payload }) => {
      if (typeof payload === 'string') {
        const event = JSON.parse(payload)
        if (event.type === 'deal') {
          deal = event
        }
      }
    })
  })
  assert.equal(await button(guestPage, 'Play Draft Match').count(), 0)
  await guestPage.getByRole('status').filter({ hasText: 'to open the draft match.' }).waitFor()
  const spectator = await browser.newContext({ baseURL, ignoreHTTPSErrors: localTls })
  try {
    const foreign = await guest.request.post(roomPath + '/match-table', {
      data: { code: '1234567890abcdef1234567890abcdef' },
    })
    assert.equal(foreign.status(), 403)
    await button(hostPage, 'Play Draft Match').click()
    await button(guestPage, 'Join Draft Match').waitFor()
    const publicRoom = await json(await spectator.request.get(roomPath))
    assert.equal(publicRoom.matchTable ?? null, null)
  } finally {
    await spectator.close()
  }

  try {
    await hostPage.waitForURL(/\/play\/table#/, { timeout: 10_000 })
  } catch (error) {
    throw new Error(
      (await hostPage.getByRole('alert').allTextContents()).join(' ') ||
        'Opening the table timed out',
      { cause: error },
    )
  }
  await hostPage
    .getByRole('region', { name: 'Seat 1' })
    .getByText('Draft match test host’s draft deck')
    .waitFor()
  console.log('Draft builder opened the private table and handed it the host deck.')
  await button(guestPage, 'Join Draft Match').click()
  await guestPage.waitForURL(/\/play\/table#/)
  await guestPage
    .getByRole('region', { name: 'Seat 2' })
    .getByText('Draft match test guest’s draft deck')
    .waitFor()
  console.log('Guest used the invite from their draft builder and arrived with their own deck.')
  await button(guestPage, 'Choose: Your deck').click()
  await button(guestPage, 'Import deck').click()
  const paste = guestPage.getByRole('textbox', { name: 'Paste your deck list', exact: true })
  await paste.fill(exported)
  await paste.press('Control+Enter')
  await button(guestPage, 'Play').click({ timeout: 90_000 })
  await guestPage
    .getByRole('region', { name: 'Seat 2' })
    .getByText('Imported deck', { exact: true })
    .waitFor()
  await button(guestPage, 'I’m ready, seat 2').click()
  console.log('Saved printer-format list imported with its sideboard.')
  await button(hostPage, 'Start game').click()
  await Promise.all(
    [hostPage, guestPage].map((page) => button(page, 'Keep hand').click({ timeout: 90_000 })),
  )
  for (const page of [hostPage, guestPage]) {
    await page.locator('[data-board][data-turn="1"]').waitFor({ timeout: 20_000 })
  }
  assert.equal(deal.format, 'draft')
  assert.deepEqual(
    deal.players.map(({ deck }) => counts(deck.list)),
    [
      [40, 8],
      [40, 8],
    ],
  )
  console.log(
    'Two drafted decks started an actual game with 40 main-deck cards and 8 drafted sideboard cards per seat.',
  )
} finally {
  if (roomPath) {
    await host.request.delete(roomPath)
  }
  await browser.close()
}
