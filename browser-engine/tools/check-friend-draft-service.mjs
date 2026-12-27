import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { chromium, request } from 'playwright'

const baseURL = process.env['FRIEND_DRAFT_TEST_URL'] ?? 'http://127.0.0.1:45922'
const path = '/api/friend-drafts'
const packs = ['2ED', 'ARN', 'ATQ']
const button = (page, name) => page.getByRole('button', { name, exact: true })
const firstCard = (page) => page.locator('button[data-card]').first()
const ready = (page, round, pick) =>
  Promise.all([
    page.getByText(`Pack ${round}`, { exact: true }).waitFor({ timeout: 20000 }),
    page.getByText(`Pick ${pick}`, { exact: true }).waitFor({ timeout: 20000 }),
    firstCard(page).waitFor({ timeout: 20000 }),
  ])

async function ok(response) {
  assert.ok(response.ok(), `${response.status()} ${await response.text()}`)
  return response.json()
}

async function apiPod(humans, seats, fillWithBots) {
  const contexts = await Promise.all(
    Array.from({ length: humans }, () => request.newContext({ baseURL })),
  )
  const [host, ...guests] = contexts
  let code
  try {
    const opened = await ok(
      await host.post(path, { data: { name: 'Host', seats, packSets: packs } }),
    )
    code = opened.code
    const roomPath = `${path}/${code}`
    for (const [index, guest] of guests.entries()) {
      await ok(await guest.post(roomPath + '/join', { data: { name: `Guest ${index + 1}` } }))
    }
    const started = await ok(await host.post(roomPath + '/start', { data: { fillWithBots } }))
    assert.equal(started.bots, fillWithBots ? seats - humans : 0)
    const views = await Promise.all(contexts.map(async (client) => ok(await client.get(roomPath))))
    assert.equal(new Set(views.map(({ seat }) => seat)).size, humans)
    assert.equal(new Set(views.map(({ draft }) => draft.packId)).size, humans)
    assert.ok(views.every(({ draft }) => draft.pack.length === 15 && draft.pool.length === 0))
    if (guests.length) {
      const foreign = await guests[0].post(roomPath + '/pick', {
        data: { turn: 0, packId: views[0].draft.packId, card: views[0].draft.pack[0] },
      })
      assert.equal(foreign.status(), 409, 'A guest cannot pick from another seat’s booster')
    }
    for (const [index, client] of contexts.entries()) {
      const draft = views[index].draft
      await ok(
        await client.post(roomPath + '/pick', {
          data: { turn: draft.turn, packId: draft.packId, card: draft.pack[0] },
        }),
      )
    }
    const advanced = await Promise.all(
      contexts.map(async (client) => ok(await client.get(roomPath))),
    )
    assert.ok(advanced.every(({ draft }) => draft.turn === 1 && draft.pool.length === 1))
    assert.ok(advanced.every(({ draft }) => draft.pack.length === 14))
    console.log(`${humans} humans, ${started.bots} bots — all seats passed the first booster.`)
  } finally {
    if (code) {
      await host.delete(`${path}/${code}`)
    }
    await Promise.all(contexts.map((context) => context.dispose()))
  }
}

async function browserPod() {
  const browser = await chromium.launch({ channel: 'chrome' })
  const contexts = await Promise.all(
    Array.from({ length: 8 }, () =>
      browser.newContext({ baseURL, viewport: { width: 1260, height: 940 } }),
    ),
  )
  const [host] = contexts
  let code
  try {
    const email = `friend-draft-${Date.now()}@example.com`
    assert.ok((await host.request.post('/api/auth/request-code', { data: { email } })).ok())
    assert.ok(
      (await host.request.post('/api/auth/verify', { data: { email, code: '123456' } })).ok(),
    )
    const pages = await Promise.all(
      contexts.map(async (context) => {
        await context.route('**/*', (route) => {
          if (new URL(route.request().url()).origin === baseURL) {
            return route.continue()
          }
          return route.abort()
        })
        return context.newPage()
      }),
    )
    const [owner, ...guests] = pages
    await owner.goto('/play/limited?mode=draft')
    await button(owner, 'Draft with friends').click()
    await owner.getByRole('textbox', { name: 'Your name' }).fill('Host')
    for (const [index, code] of packs.entries()) {
      await owner.getByRole('button', { name: new RegExp('^Pack ' + 'ABC'[index]) }).click()
      await button(owner, 'Change set').click()
      await owner.getByRole('textbox', { name: 'Search sets' }).fill(code)
      await owner.getByRole('button', { name: new RegExp('^' + code + '\\b') }).click()
    }
    await button(owner, 'Open draft lobby').click()
    await owner.getByText('1 of 8 seats filled', { exact: true }).waitFor()
    const invite = owner.url()
    code = new URL(invite).searchParams.get('table')
    await Promise.all(
      guests.map(async (page, i) => {
        await page.goto(invite)
        await page.getByRole('textbox', { name: 'Your name' }).fill(`Guest ${i + 1}`)
        await button(page, 'Join draft').click()
        await page.getByText('Waiting for the host to start.', { exact: true }).waitFor()
      }),
    )
    await owner.getByText('8 of 8 seats filled', { exact: true }).waitFor()
    await owner.getByRole('checkbox', { name: 'Fill empty seats with bots' }).uncheck()
    await owner.getByText('8 players, 0 bots', { exact: true }).waitFor()
    await button(owner, 'Start draft').click()
    await Promise.all(pages.map((page) => ready(page, 1, 1)))
    await firstCard(owner).hover()
    await owner.getByRole('complementary', { name: /inspection$/ }).waitFor()
    await guests[0].reload()
    await ready(guests[0], 1, 1)
    console.log(
      'Eight signed-in or guest browsers joined through the actual UI. Card preview and seat reload passed.',
    )

    for (const [round, count] of [
      [1, 15],
      [2, 8],
      [3, 8],
    ]) {
      for (let pick = 1; pick <= count; pick++) {
        await Promise.all(
          pages.map(async (page) => {
            await ready(page, round, pick)
            await firstCard(page).click()
          }),
        )
      }
      console.log(`All eight human seats completed booster round ${round}.`)
    }

    await Promise.all(pages.map((page) => button(page, 'Download .txt').waitFor()))
    const views = await Promise.all(
      contexts.map(async (context) => ok(await context.request.get(`${path}/${code}`))),
    )
    assert.ok(
      views.every(({ bots, draft }) => bots === 0 && draft.finished && draft.pool.length === 31),
    )
    const reopened = await ok(
      await host.request.post(path, { data: { name: 'Host', seats: 2, packSets: packs } }),
    )
    try {
      assert.notEqual(reopened.code, code, 'A completed draft must not take over a new draft')
      assert.equal(reopened.started, false)
      const original = await ok(await host.request.get(`${path}/${code}`))
      assert.equal(original.draft.finished, true)
      assert.equal(original.draft.pool.length, 31)
    } finally {
      if (reopened.code !== code) {
        await host.request.delete(`${path}/${reopened.code}`)
      }
    }
    const downloaded = owner.waitForEvent('download')
    await button(owner, 'Download .txt').click()
    const text = readFileSync(await (await downloaded).path(), 'utf8')
    assert.match(text, /^Deck\n(?:[1-9]\d* .+\n)+\nSideboard\n/)
    await button(owner, 'New Draft with Friends').click()
    await owner.waitForURL(/friends=1$/)
    await button(owner, 'Open draft lobby').waitFor()
    console.log(
      'Eight human-only pools finished with 31 cards each. The Forge Web builder exported printer-ready text.',
    )
  } finally {
    if (code) {
      await host.request.delete(`${path}/${code}`)
    }
    await browser.close()
  }
}

for (let count = 2; count <= 8; count++) {
  await apiPod(count, 8, false)
}
await apiPod(2, 8, true)
await browserPod()
