import { expect, test, type Page } from '@playwright/test'
import { setTimeout as delay } from 'node:timers/promises'
import { pageAnswer } from '../../tools/browser-driver/page-answer.ts'
import { driveMatch } from '../../tools/browser-driver/runner.ts'
import type { CopilotProposal } from '../../tools/browser-driver/types.ts'
import type { BrowserRelease } from '../../client/src/engine/worker/browser-release'
import { ENGINE_WORKER } from '../support/engine-worker'
import { recordAnalytics } from '../support/engine-runtime'
import { stubCardArt } from '../support/card-art'
import { signIn } from '../support/sign-in'
import { endMatch, horizon } from '../support/engine-match'

// No test reaches the live art CDN.
test.beforeEach(({ page }) => stubCardArt(page))

async function authenticate(page: Page): Promise<void> {
  await signIn(page, 'browser-engine')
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
  await endMatch(page)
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
  // The page's second game still knows its cards and paints their art.
  await expect(page.locator('[data-zone="hand"][data-owner="self"] [data-card]')).toHaveCount(7)
  await expect(page.locator('[data-board] canvas[data-art]')).toHaveAttribute('data-art', 'ready')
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
    getAdvice: () =>
      pageAnswer(page, () => ({ answer: window.__greBrowserAdvice() })) as Promise<CopilotProposal>,
  })
  expect(played.decisions.length).toBeGreaterThan(1)
  await expect(page.getByText('Preparing game')).toBeHidden()
  await page.screenshot({ path: info.outputPath('constructed-after-action.png') })

  expect(configRequests).toEqual([])
  expect(gameplayRequests).toEqual([])
  expect(engineRequests).toContain('/browser-engine/release.json')
  // A cached copy of an older engine file is never asked for: each URL names its own bytes.
  for (const path of [
    'web/engine-wasm-worker.js',
    'wasm/engine-wasm-runtime.js',
    'wasm/engine-wasm.wasm.br',
  ]) {
    const asset = await releaseAsset(page, path)
    expect(asset.url).toContain(`/objects/${asset.sha256}/`)
    expect(engineRequests).toContain(asset.url)
  }
  await info.attach('network-boundary', {
    body: JSON.stringify({ engineRequests, configRequests, gameplayRequests }, null, 2),
    contentType: 'application/json',
  })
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

test('a corrupt module offers a retry that plays on a fresh worker', async ({ page }, info) => {
  await authenticate(page)
  const events = await recordAnalytics(page)
  const module = await releaseAsset(page, 'wasm/engine-wasm.wasm.br')
  // The bytes stay wrong until the player retries: the lobby's warmup downloads the same file, so a
  // one-shot fault would be spent before Play.
  let broken = true
  await page
    .context()
    .route(`**${module.url}`, (route) =>
      broken ? route.fulfill({ body: Buffer.alloc(module.bytes, 7) }) : route.fallback(),
    )
  const workers: string[] = []
  page.on('worker', (worker) => workers.push(worker.url()))
  await page.goto('/play/game?traffic=smoke')
  await startBrowserGame(page)
  await expectRetry(page)
  await page.screenshot({ path: info.outputPath('a-corrupt-module.png') })
  expect(await events()).toContain('browser-lifecycle')
  broken = false
  await page.getByRole('button', { name: 'Retry in browser', exact: true }).click()
  await waitForBoard(page)
  expect(workers.filter((url) => ENGINE_WORKER.test(url)).length).toBeGreaterThanOrEqual(2)
  await expect(page.getByRole('alert')).toBeHidden()
})

test(
  'background suspension survives and refresh resumes the local match',
  { tag: '@nightly' },
  async ({ page, browserName }) => {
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
    // Really longer than the page's 60 s command and heartbeat deadlines: a freeze that outlasts them is the claim.
    await delay(65_000)
    await cdp.send('Page.setWebLifecycleState', { state: 'active' })
    const progressed = await driveMatch(page, {
      maxActions: 1,
      timeoutMs: 60_000,
      progressTimeoutMs: 30_000,
      stallLimit: 2,
      getAdvice: () =>
        pageAnswer(page, () => ({
          answer: window.__greBrowserAdvice(),
        })) as Promise<CopilotProposal>,
    })
    expect(progressed.decisions).toHaveLength(1)
    // The AI plays on after the answer; the save stands at the player's next decision.
    await horizon(page)
    const position = await page.evaluate(() => window.__greState!()!.positionKey)
    await page.reload()
    // The saved match replays to the same position.
    await expect
      .poll(() => page.evaluate(() => window.__greState?.()?.positionKey), { timeout: 240_000 })
      .toBe(position)
    expect(await page.evaluate(() => window.__greState!()!.matchId)).toBe(firstMatchId)
    await expect(page.getByRole('alert')).toBeHidden()
    expect(gameplayRequests).toEqual([])
    await cdp.detach()
  },
)
