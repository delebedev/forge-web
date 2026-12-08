import { startScenario } from '../support/gre-scenario'
import { readFileSync } from 'node:fs'
import { loadAcceptanceSuite, runGreAcceptanceSteps } from '../support/gre-acceptance'
import { expect, test, type Page } from '@playwright/test'
import { setTimeout as delay } from 'node:timers/promises'
import { driveMatch } from '../../tools/browser-driver/runner.ts'
import type { CopilotProposal } from '../../tools/browser-driver/types.ts'
import type { BrowserRelease } from '../../src/engine/worker/browser-release'
import { ENGINE_WORKER } from '../support/engine-worker'
import { recordAnalytics } from '../support/engine-runtime'

async function authenticate(page: Page): Promise<void> {
  const email = `browser-engine-${Date.now()}@example.test`
  await page.request.post('/api/auth/request-code', { data: { email } })
  const response = await page.request.post('/api/auth/verify', {
    data: { email, code: '123456' },
  })
  expect(response.ok()).toBe(true)
}

async function waitForBoard(page: Page): Promise<void> {
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const state = window.__greState?.()
          return Boolean(state?.connected && (state.hand.length > 0 || state.gameOver))
        }),
      { timeout: 240_000 },
    )
    .toBe(true)
}

async function startBrowserGame(page: Page): Promise<void> {
  await page.getByRole('button', { name: /^Start (?:server )?game$/ }).click()
}

test('browser play is the lazy default and opens both shared match formats', async ({
  page,
}, info) => {
  await authenticate(page)
  const engineRequests: string[] = []
  const gameplayRequests: string[] = []
  const configRequests: string[] = []
  page.on('request', (request) => {
    const url = new URL(request.url())
    if (url.pathname === '/api/client-config') {
      configRequests.push(url.pathname)
    }
    if (url.pathname.startsWith('/browser-engine/')) {
      engineRequests.push(url.pathname)
    }
    if (/^\/api\/gre\/(?:start|resume|abandon)$/.test(url.pathname)) {
      gameplayRequests.push(url.pathname)
    }
  })

  await page.goto('/play/game?traffic=smoke')
  const primary = page.getByRole('button', { name: 'Start game', exact: true })
  await expect(primary).toBeEnabled()
  const primaryBox = await primary.boundingBox()
  expect(primaryBox).not.toBeNull()
  expect(await page.evaluate(() => sessionStorage.getItem('forge:gre:lastMatchConfig'))).toBeNull()

  await page.screenshot({ path: info.outputPath('lobby-1280x720.png') })

  await primary.click()
  await page.waitForURL(/\/match\/commander/)
  await waitForBoard(page)
  await page.screenshot({ path: info.outputPath('commander-opening.png') })
  await page.getByRole('button', { name: /End Match/, exact: true }).click()
  await page.waitForURL(/\/play\/game/)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.screenshot({ path: info.outputPath('lobby-1440x900.png') })

  await page.getByRole('button', { name: 'Constructed', exact: true }).click()
  const imageRequests: string[] = []
  page.on('request', (request) => {
    if (/scryfall|\/api\/public\/cards\/image/.test(request.url())) {
      imageRequests.push(request.url())
    }
  })
  await startBrowserGame(page)
  await page.waitForURL(/\/match\/constructed/)
  await waitForBoard(page)
  await page.screenshot({ path: info.outputPath('constructed-opening.png') })
  expect(imageRequests.some((url) => url.startsWith('https://cards.scryfall.io/'))).toBe(true)
  expect(
    imageRequests.filter((url) => /api\.scryfall\.com|\/api\/public\/cards\/image/.test(url)),
  ).toEqual([])
  const played = await driveMatch(page, {
    maxActions: 3,
    timeoutMs: 60_000,
    progressTimeoutMs: 30_000,
    stallLimit: 4,
    getAdvice: () => page.evaluate(() => window.__greBrowserAdvice()) as Promise<CopilotProposal>,
  })
  expect(played.decisions.length).toBeGreaterThan(1)
  await expect(page.getByText('Preparing game')).toBeHidden()
  await page.screenshot({ path: info.outputPath('constructed-after-action.png') })

  expect(configRequests).toEqual([])
  expect(gameplayRequests).toEqual([])
  expect(engineRequests).toContain('/browser-engine/release.json')
  await info.attach('network-boundary', {
    body: JSON.stringify({ engineRequests, configRequests, gameplayRequests }, null, 2),
    contentType: 'application/json',
  })
})

test('browser bootstrap stays visible and a second local game keeps its card catalog', async ({
  page,
}, info) => {
  await authenticate(page)
  const workerReady = page.waitForEvent('worker')
  await page.goto('/play/game?traffic=smoke')
  await page.getByRole('combobox', { name: 'AI opponent' }).selectOption('mirror')
  await page.getByRole('button', { name: 'Start game', exact: true }).click()
  const worker = await workerReady
  await worker.evaluate(() => {
    const send = self.postMessage.bind(self)
    const held: unknown[] = []
    self.postMessage = (message: unknown) => {
      if ((message as { event?: string }).event === 'frame') {
        held.push(message)
      } else {
        send(message)
      }
    }
    Object.assign(self, {
      releaseBootstrap: () => {
        self.postMessage = send
        held.splice(0).forEach((message) => send(message))
      },
    })
  })
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const state = window.__greState()
          return Boolean(state?.connected && state.matchId.startsWith('browser-'))
        }),
      { timeout: 240_000 },
    )
    .toBe(true)
  await expect(
    page.getByRole('status').filter({ hasText: 'Preparing browser game' }),
  ).toContainText('Preparing your opening hand')
  await page.screenshot({ path: info.outputPath('pending-bootstrap.png') })
  await worker.evaluate(() => (self as unknown as { releaseBootstrap(): void }).releaseBootstrap())
  await waitForBoard(page)
  await expect(page.getByText('Preparing your opening hand')).toBeHidden()
  await page.goBack()
  await expect(page.getByRole('heading', { name: 'What are you playing?' })).toBeVisible()
  await page.getByRole('button', { name: 'Start game', exact: true }).click()
  await expect.poll(() => page.evaluate(() => window.__greState()?.hand.length ?? 0)).toBe(7)
  const hand = page.locator('[data-zone="hand"][data-owner="self"]')
  await expect
    .poll(() =>
      hand.evaluate(
        (zone) =>
          Array.from(zone.querySelectorAll('img')).filter(
            (image) =>
              image.complete &&
              image.naturalWidth > 0 &&
              getComputedStyle(image).visibility === 'visible',
          ).length,
      ),
    )
    .toBe(7)
  await page.screenshot({ path: info.outputPath('local-art-second-game.png') })
  await page.getByRole('button', { name: 'Keep hand', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Opening hand', exact: true })).toBeHidden()
  await page.getByRole('button', { name: /End Match/, exact: true }).click()
  await expect(page.getByRole('heading', { name: 'What are you playing?' })).toBeVisible()
})

test('a browser without required APIs shows an honest retry', async ({ page }) => {
  await page.addInitScript(() =>
    Object.defineProperty(window, 'Worker', { value: undefined, configurable: true }),
  )
  await authenticate(page)
  // Hold the deck library so its own loading status shows beside the availability message.
  let releaseDecks = () => {}
  const decksHeld = new Promise<void>((resolve) => (releaseDecks = resolve))
  await page.route(/\/api\/decks\?/, async (route) => {
    await decksHeld
    await route.continue()
  })
  await page.goto('/play/game?traffic=smoke')
  await expect(
    page.getByRole('button', { name: 'Browser unavailable', exact: true }),
  ).toBeDisabled()
  await expect(page.getByRole('status').getByText('Loading your decks…')).toBeVisible()
  const availability = page.getByRole('status').filter({ hasText: 'Web Workers are unavailable' })
  await expect(availability).toBeVisible()
  releaseDecks()
  await expect(page.getByText('Loading your decks…')).toBeHidden()
  await availability.getByRole('button', { name: 'Check browser again', exact: true }).click()
  await expect(
    page.getByRole('button', { name: 'Browser unavailable', exact: true }),
  ).toBeDisabled()
  await expect(availability).toBeVisible()
})

test('a browser without WasmGC is told to update, in Play and in a challenge', async ({
  page,
}, info) => {
  await page.addInitScript(() => {
    localStorage.setItem('forge:gre:priority-flag:hideCardArt', 'true')
    // Every engine feature probe fails, as in a browser without WasmGC or exception handling.
    WebAssembly.validate = () => false
  })
  const events = await recordAnalytics(page)
  const workers: string[] = []
  page.on('worker', (worker) => workers.push(worker.url()))
  await authenticate(page)
  await page.goto('/play/game?traffic=smoke')
  await expect(
    page.getByRole('button', { name: 'Browser unavailable', exact: true }),
  ).toBeDisabled()
  const notice = page.getByRole('status').filter({ hasText: "can't run the game" })
  await expect(notice).toContainText('Update it')
  // On a phone the notice sits below the deck list; deck tiles carry card art, masked here.
  await notice.scrollIntoViewIfNeeded()
  await page.screenshot({
    path: info.outputPath('unsupported-play.png'),
    mask: [page.locator('img')],
  })
  expect(await events()).toEqual(['engine-unsupported'])

  // A challenge opens straight into the match view, which must not start an engine either.
  await page.goto('/challenge/growth-curve-v1')
  const panel = page.getByRole('alert').filter({ hasText: "This browser can't run the game" })
  await expect(panel).toBeVisible()
  await page.screenshot({ path: info.outputPath('unsupported-challenge.png') })
  expect((await events()).filter((name) => name === 'engine-unsupported')).toHaveLength(1)
  // The panel sits above the board on a phone too: its button takes the click.
  await panel.getByRole('button').click()
  await expect(page).not.toHaveURL(/growth-curve-v1/)
  expect(workers.filter((url) => ENGINE_WORKER.test(url))).toEqual([])
})

test('an initializing browser game can be cancelled without leaving a stale match', async ({
  page,
}) => {
  await authenticate(page)
  let releaseRequest: (() => void) | undefined
  await page.route('**/browser-engine/release.json', async (route) => {
    await new Promise<void>((resolve) => {
      releaseRequest = resolve
    })
    await route.abort()
  })
  await page.goto('/play/game?traffic=smoke')
  await startBrowserGame(page)
  await expect(page.locator('section[role="status"]')).toContainText('Preparing browser game')
  await page.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(page).toHaveURL(/\/play\/game/)
  expect(await page.evaluate(() => window.__greState?.() ?? null)).toBeNull()
  releaseRequest?.()
})

test('a blocked release offers a retry', async ({ page, context }, info) => {
  await authenticate(page)
  await context.route('**/browser-engine/release.json', (route) => route.fulfill({ status: 503 }))
  await page.goto('/play/game?traffic=smoke')
  await startBrowserGame(page)
  await expectRetry(page)
  await page.screenshot({ path: info.outputPath('release-failure.png') })
})

async function expectRetry(page: Page): Promise<void> {
  await expect(page.getByRole('button', { name: 'Retry in browser', exact: true })).toBeVisible({
    timeout: 240_000,
  })
  await expect(page.getByRole('alert')).toContainText('could not start')
  // The player can reach it: no failure text pushes it off screen.
  await page
    .getByRole('button', { name: 'Retry in browser', exact: true })
    .click({ trial: true, timeout: 5_000 })
}

async function releaseAsset(page: Page, path: string) {
  const manifest = (await (
    await page.request.get('/browser-engine/release.json')
  ).json()) as BrowserRelease
  return manifest.assets.find((asset) => asset.path === path)!
}

test('worker, loader and module bypass stale cached URLs', async ({ page, context }) => {
  await authenticate(page)
  const requests: string[] = []
  context.on('request', (request) => {
    if (new URL(request.url()).pathname.startsWith('/browser-engine/')) {
      requests.push(new URL(request.url()).pathname)
    }
  })
  const manifest = (await (
    await page.request.get('/browser-engine/release.json')
  ).json()) as BrowserRelease
  const paths = [
    'web/engine-wasm-worker.js',
    'wasm/engine-wasm-runtime.js',
    'wasm/engine-wasm.wasm.gz',
  ]
  const assets = paths.map((path) => manifest.assets.find((asset) => asset.path === path)!)
  await page.goto('/play/game?traffic=smoke')
  await startBrowserGame(page)
  await waitForBoard(page)
  for (const asset of assets) {
    expect(asset.url).toContain(`/objects/${asset.sha256}/`)
    expect(requests).toContain(asset.url)
  }
})

/**
 * Start failures, held until the player retries (the lobby's warmup downloads the same files, so a
 * one-shot fault would be spent before Play): the game offers a retry, which plays on a fresh
 * worker. Each returns the switch that lifts the fault.
 */
const START_FAULTS = {
  // The module's bytes do not match the release.
  'a corrupt module': async (page: Page) => {
    const module = await releaseAsset(page, 'wasm/engine-wasm.wasm.gz')
    let broken = true
    await page
      .context()
      .route(`**${module.url}`, (route) =>
        broken ? route.fulfill({ body: Buffer.alloc(module.bytes, 7) }) : route.fallback(),
      )
    return () => (broken = false)
  },
  'a blocked worker': async (page: Page) => {
    const worker = await releaseAsset(page, 'web/engine-wasm-worker.js')
    let broken = true
    await page
      .context()
      .route(`**${worker.url}`, (route) =>
        broken ? route.abort('blockedbyclient') : route.fallback(),
      )
    return () => (broken = false)
  },
} as const

for (const [fault, inject] of Object.entries(START_FAULTS)) {
  test(`${fault} offers a retry that plays on a fresh worker`, async ({ page }, info) => {
    await authenticate(page)
    const events = await recordAnalytics(page)
    const repair = await inject(page)
    const workers: string[] = []
    page.on('worker', (worker) => workers.push(worker.url()))
    await page.goto('/play/game?traffic=smoke')
    await startBrowserGame(page)
    await expectRetry(page)
    await page.screenshot({ path: info.outputPath(`${fault.replaceAll(' ', '-')}.png`) })
    expect(await events()).toContain('browser-lifecycle')
    repair()
    await page.getByRole('button', { name: 'Retry in browser', exact: true }).click()
    await waitForBoard(page)
    expect(workers.filter((url) => ENGINE_WORKER.test(url)).length).toBeGreaterThanOrEqual(
      fault === 'a blocked worker' ? 1 : 2,
    )
    await expect(page.getByRole('alert')).toBeHidden()
  })
}

test('a start that fails once restarts on a fresh worker without a click', async ({ page }) => {
  await authenticate(page)
  await page.addInitScript(() => {
    const events: { name: string; data?: Record<string, unknown> }[] = []
    Object.assign(window, { __lifecycle: events })
    const umami = {
      track: (name: string, data?: Record<string, unknown>) => void events.push({ name, data }),
      identify: () => undefined,
    }
    Object.defineProperty(window, 'umami', { configurable: false, get: () => umami, set: () => {} })
  })
  const worker = await releaseAsset(page, 'web/engine-wasm-worker.js')
  let armed = false
  let blocked = 0
  await page.context().route(`**${worker.url}`, (route) => {
    if (armed && blocked === 0) {
      blocked++
      return route.abort('blockedbyclient')
    }
    return route.fallback()
  })
  await page.goto('/play/game?traffic=smoke')
  await page.waitForLoadState('networkidle')
  armed = true
  await startBrowserGame(page)
  await waitForBoard(page)
  expect(blocked).toBe(1)
  await expect(page.getByRole('alert')).toHaveCount(0)
  const stages = await page.evaluate(() =>
    (
      window as unknown as { __lifecycle: { name: string; data?: Record<string, unknown> }[] }
    ).__lifecycle
      .filter((event) => event.name === 'browser-lifecycle')
      .map((event) => ({ stage: event.data?.['stage'], autoRetry: event.data?.['auto_retry'] })),
  )
  expect(stages.map((event) => event.stage)).toContain('auto-retry')
  expect(stages.map((event) => event.stage)).not.toContain('failed')
  expect(stages.find((event) => event.stage === 'match-started')?.autoRetry).toBe(1)
})

test('background suspension survives and refresh offers a fresh local match', async ({
  page,
  browserName,
}) => {
  test.skip(browserName !== 'chromium', 'Freezing the page needs the Chrome DevTools Protocol')
  test.setTimeout(600_000)
  await authenticate(page)
  const gameplayRequests: string[] = []
  page.on('request', (request) => {
    const pathname = new URL(request.url()).pathname
    if (/^\/api\/gre\/(?:start|resume|abandon)$/.test(pathname)) {
      gameplayRequests.push(pathname)
    }
  })
  await page.goto('/play/game?traffic=smoke')
  await page.getByRole('button', { name: 'Constructed', exact: true }).click()
  await startBrowserGame(page)
  await waitForBoard(page)
  const firstMatchId = await page.evaluate(() => window.__greState!()!.matchId)
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Page.setWebLifecycleState', { state: 'frozen' })
  await delay(65_000)
  await cdp.send('Page.setWebLifecycleState', { state: 'active' })
  const progressed = await driveMatch(page, {
    maxActions: 1,
    timeoutMs: 60_000,
    progressTimeoutMs: 30_000,
    stallLimit: 2,
    getAdvice: () => page.evaluate(() => window.__greBrowserAdvice()) as Promise<CopilotProposal>,
  })
  expect(progressed.decisions).toHaveLength(1)
  await page.reload()
  await expect(page.getByRole('alert')).toContainText('Local game ended')
  await page.getByRole('button', { name: 'Start again', exact: true }).click()
  await waitForBoard(page)
  expect(await page.evaluate(() => window.__greState!()!.matchId)).not.toBe(firstMatchId)
  expect(gameplayRequests).toEqual([])
  await cdp.detach()
})

for (const [name, keyword] of [
  ['Goblin Trailblazer', 'Menace'],
  ['Zurgo Bellstriker', 'Dash'],
] as const) {
  test(`card inspection shows ${keyword} help with optional artwork`, async ({
    page,
    browserName,
  }) => {
    await authenticate(page)
    const workers: string[] = []
    page.on('worker', (worker) => workers.push(worker.url()))
    await startScenario(page, `inspection-${name.toLowerCase().replaceAll(' ', '-')}`)

    expect(workers.some((url) => ENGINE_WORKER.test(url))).toBe(true)

    const card = page.locator(`[data-zone="hand"][data-owner="self"] [data-card="${name}"]`).first()
    await card.hover()
    const help = page.getByRole('complementary', { name: 'Card mechanics' })
    await expect(
      help.getByRole('heading', { name: new RegExp(`^${keyword}(?: Cost|$)`) }),
    ).toBeVisible()
    const inspection = page.getByRole('complementary', { name: `${name} inspection` })
    await expect(inspection.locator('[data-layout]').first()).not.toContainText(
      keyword === 'Menace' ? 'two or more creatures' : 'You may cast this spell for its dash cost',
    )
    if (keyword === 'Dash') {
      await expect(help.getByLabel('Cost 1 R')).toBeVisible()
    }
    await page.getByRole('button', { name: 'Board options', exact: true }).click()
    await page.getByRole('checkbox', { name: 'Hide card art', exact: true }).check()
    await page.keyboard.press('Escape')
    await card.hover()
    await expect
      .poll(() =>
        page
          .locator('[data-board] img')
          .evaluateAll((images) =>
            images.every((img) => getComputedStyle(img).visibility === 'hidden'),
          ),
      )
      .toBe(true)
    await page.mouse.move(2, 2)
    // WebKit's Tab skips buttons unless Safari's "Press Tab to highlight each item" is on;
    // Option-Tab reaches every control there.
    const nextControl = browserName === 'webkit' ? 'Alt+Tab' : 'Tab'
    let focused = false
    for (let tabs = 0; tabs < 100 && !focused; tabs += 1) {
      await page.keyboard.press(nextControl)
      focused = await card.evaluate(
        (element) => element === document.activeElement || element.contains(document.activeElement),
      )
    }
    expect(focused).toBe(true)
    await expect(
      help.getByRole('heading', { name: new RegExp(`^${keyword}(?: Cost|$)`) }),
    ).toBeVisible()
    await page.getByRole('button', { name: 'Board options', exact: true }).click()
    await page.getByRole('checkbox', { name: 'Hide card art', exact: true }).uncheck()
    await page.keyboard.press('Escape')
    await expect
      .poll(() =>
        page
          .locator('[data-board] img')
          .evaluateAll((images) =>
            images.some((img) => getComputedStyle(img).visibility === 'visible'),
          ),
      )
      .toBe(true)
    await page.evaluate(() => window.__greAct('concede'))
  })
}

test('Selvala Browser Local vote resolves in the actual browser engine', async ({ page }) => {
  test.setTimeout(300_000)
  const scenario = loadAcceptanceSuite('voting').scenarios.find(
    (entry) => entry.id === 'selvala-free',
  )!
  const text = readFileSync(
    new URL('../../leyline/data/puzzles/selvala-vote.pzl', import.meta.url),
    'utf8',
  )
  await authenticate(page)
  await page.route('**/api/puzzles/selvala-vote', (route) =>
    route.fulfill({
      json: { id: 'selvala-vote', title: 'Selvala vote', text, createdAt: '' },
    }),
  )
  await page.goto('/challenge/selvala-vote')
  await expect(
    page.locator('[data-zone="hand"][data-owner="self"] [data-card]').first(),
  ).toBeVisible({ timeout: 240_000 })
  expect(await page.evaluate(() => window.__greState?.()?.matchId.startsWith('browser-'))).toBe(
    true,
  )
  await runGreAcceptanceSteps(page, { steps: scenario.steps.slice(0, 2) })
  await expect(page.getByRole('heading', { name: 'Cast your vote', exact: true })).toBeVisible()
  await runGreAcceptanceSteps(page, { steps: scenario.steps.slice(2) }, { stepDelayMs: 0 })
  await page.screenshot({ path: test.info().outputPath('resolved.png') })
})
