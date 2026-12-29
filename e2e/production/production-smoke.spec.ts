/**
 * Production smoke: a real Commander game against the AI on the deployed site, through the same edge
 * players reach. It checks the engine's startup objects against the release manifest, starts a guest
 * game with a ready-made deck, waits for the opening hand, keeps it and passes priority once.
 * On the trial copy of a release (`FORGE_WEB_TRIAL_CODE`) it also signs in and pastes a deck.
 *
 * Isolation from player traffic: the tab enters with `?traffic=smoke` (no session replay, events
 * tagged smoke), and the analytics host, browser error reports and replay uploads are blocked, so
 * the guest game leaves nothing beyond its own tab. The account test saves a player and a deck, so it runs
 * only on the trial copy, whose data is thrown away.
 *
 * Each failure message starts with the stage that failed: `release objects`, `server`, `engine start`,
 * `board` or `account`. Only network failures are retried, once.
 */
import { expect, test, type Page } from '@playwright/test'
import type { BrowserReleaseAsset } from '../../client/src/engine/worker/browser-release'
import { pageAnswer } from '../../tools/browser-driver/page-answer'
import { signInWithCode, uniqueEmail } from '../support/sign-in'
import {
  objectProblem,
  startupObjects,
  TRANSIENT_STATUSES,
  type ObservedObject,
  type ReleaseManifest,
} from './release-objects'

const START_TIMEOUT_MS = 150_000
const ANSWER_TIMEOUT_MS = 60_000

test.use({ serviceWorkers: 'block' })

type Stage = 'release objects' | 'server' | 'engine start' | 'board' | 'account'

/** Fails the test with the stage that broke, so a red publish says where to look. */
function fail(stage: Stage, detail: string): never {
  throw new Error(`[${stage}] ${detail}`)
}

/** Runs one stage; any error it throws, such as an action timeout, names the stage. */
function stage(name: Stage, body: () => Promise<void>): Promise<void> {
  return test.step(name, async () => {
    try {
      await body()
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      throw message.startsWith(`[${name}]`) ? error : new Error(`[${name}] ${message}`)
    }
  })
}

async function isolate(page: Page, reports: string[], objectLog: string[]): Promise<void> {
  await page.route(/^https:\/\/a\.forgeweb\.app\//, (route) => route.abort('blockedbyclient'))
  await page.route('**/api/errors', async (route) => {
    reports.push(route.request().postData()?.slice(0, 500) ?? '')
    await route.abort('blockedbyclient')
  })
  await page.route('**/api/browser-replays/**', (route) => route.abort('blockedbyclient'))
  // Requests of the engine worker reach the page's response events in Chromium.
  page.context().on('response', (response) => {
    const url = new URL(response.url())
    if (url.pathname.startsWith('/browser-engine/')) {
      const encoding = response.headers()['content-encoding'] ?? 'none'
      objectLog.push(`${response.status()} ${encoding} ${url.pathname}`)
    }
  })
}

/** Loads a page, once more after a network error or an edge or gateway status. */
async function open(page: Page, path: string): Promise<void> {
  const response = await page.goto(path).catch((error: unknown) => {
    if (!/net::ERR_/.test(String(error))) {
      throw error
    }
    return null
  })
  if (!response || TRANSIENT_STATUSES.includes(response.status())) {
    await page.goto(path)
  }
}

/** Reads the release manifest past any cache, once more after a transient failure. */
type ReleaseAnswer = (ReleaseManifest & { status?: undefined }) | { status: number }

async function readRelease(page: Page): Promise<ReleaseAnswer> {
  return pageAnswer(
    page,
    (transient) => {
      async function read(retry: boolean): Promise<ReleaseAnswer> {
        try {
          const response = await fetch('/browser-engine/release.json', { cache: 'no-store' })
          if (retry && transient.includes(response.status)) {
            return read(false)
          }
          return response.ok ? response.json() : { status: response.status }
        } catch (error) {
          if (retry) {
            return read(false)
          }
          throw error
        }
      }
      return { answer: read(true) }
    },
    TRANSIENT_STATUSES,
  )
}

/** Downloads each object in the page, as the loader does, and reports what the browser got. */
async function observeObjects(
  page: Page,
  objects: BrowserReleaseAsset[],
): Promise<ObservedObject[]> {
  return pageAnswer(
    page,
    ({ urls, transient }) => {
      const hex = (buffer: ArrayBuffer) =>
        Array.from(new Uint8Array(buffer), (byte) => byte.toString(16).padStart(2, '0')).join('')
      async function observe(url: string, retry: boolean): Promise<ObservedObject> {
        try {
          const response = await fetch(url)
          if (retry && transient.includes(response.status)) {
            return observe(url, false)
          }
          const body = await response.arrayBuffer()
          return {
            status: response.status,
            contentEncoding: response.headers.get('content-encoding'),
            bytes: body.byteLength,
            sha256: hex(await crypto.subtle.digest('SHA-256', body)),
          }
        } catch (error) {
          if (retry) {
            return observe(url, false)
          }
          return {
            status: 0,
            contentEncoding: `network error: ${String(error)}`,
            bytes: 0,
            sha256: '',
          }
        }
      }
      async function all(): Promise<ObservedObject[]> {
        const observed: ObservedObject[] = []
        for (const url of urls) {
          observed.push(await observe(url, true))
        }
        return observed
      }
      return { answer: all() }
    },
    {
      urls: objects.map((object) => object.url),
      transient: TRANSIENT_STATUSES,
    },
  )
}

/** What changes when the engine answers: turn, active player and step, and the hand size. */
async function boardState(page: Page): Promise<string> {
  const status = await page
    .getByRole('status', { name: 'Match status' })
    .innerText({ timeout: 1000 })
  const hand = await page.locator('[data-zone="hand"][data-owner="self"] [data-card]').count()
  return `${status.replace(/\s+/g, ' ')}, ${hand} cards in hand`
}

test('a guest starts a real Commander game against the AI and the engine answers', async ({
  page,
}, testInfo) => {
  const reports: string[] = []
  const objectLog: string[] = []
  await isolate(page, reports, objectLog)
  const recent = () => objectLog.slice(-12).join('\n  ') || 'none'
  const alertText = async () =>
    (await page.getByRole('alert').allInnerTexts()).join(' | ').replace(/\s+/g, ' ')

  await stage('release objects', async () => {
    await open(page, '/play/game?traffic=smoke')
    const release = await readRelease(page)
    if (release.status !== undefined) {
      fail('release objects', `release.json answered HTTP ${release.status}`)
    }
    const expected = process.env['FORGE_WEB_EXPECT_RELEASE']
    if (expected && release.frontendCommit !== expected) {
      fail(
        'release objects',
        `release.json is ${release.frontendCommit ?? 'unversioned'}, expected ${expected}`,
      )
    }
    let objects: BrowserReleaseAsset[] = []
    try {
      objects = startupObjects(release)
    } catch (error) {
      fail('release objects', (error as Error).message)
    }
    const observed = await observeObjects(page, objects)
    const lines = objects.map(
      (object, index) =>
        `${object.path}: ${observed[index]!.status} ${observed[index]!.contentEncoding ?? 'none'} ${observed[index]!.bytes} bytes`,
    )
    await testInfo.attach('release-objects.txt', {
      body: lines.join('\n'),
      contentType: 'text/plain',
    })
    const problems = objects.flatMap(
      (object, index) => objectProblem(object, observed[index]!) ?? [],
    )
    if (problems.length > 0) {
      fail('release objects', problems.join('; '))
    }
    console.log(`release ${release.frontendCommit ?? release.releaseId}\n  ${lines.join('\n  ')}`)
  })

  // The guest's game runs in the browser and would not notice a server that is down.
  await stage('server', async () => {
    const status = await pageAnswer(page, () => ({
      answer: fetch('/api/health').then((response) => response.status),
    }))
    expect(status, `/api/health answered ${status}`).toBe(200)
  })

  await stage('engine start', async () => {
    await page.getByRole('button', { name: 'Commander', exact: true }).click()
    await page
      .getByRole('button', { name: /\b100 cards$/ })
      .first()
      .click()
    await page.getByRole('button', { name: 'Start game', exact: true }).click()
    await page.waitForURL(/\/match\/commander$/)
    const keep = page.getByRole('button', { name: 'Keep hand', exact: true })
    const alert = page.getByRole('alert')
    const started = Date.now()
    try {
      await expect(keep.or(alert).first()).toBeVisible({ timeout: START_TIMEOUT_MS })
    } catch {
      fail(
        'engine start',
        `no opening hand ${START_TIMEOUT_MS / 1000}s after Start game; engine requests:\n  ${recent()}`,
      )
    }
    if (await alert.count()) {
      fail(
        'engine start',
        `${await alertText()}; error reports: ${reports.length}; engine requests:\n  ${recent()}`,
      )
    }
    const hand = page.locator('[data-zone="hand"][data-owner="self"] [data-card]')
    if ((await hand.count()) === 0) {
      fail('engine start', 'the opening hand prompt shows no cards in hand')
    }
    console.log(`opening hand after ${Math.round((Date.now() - started) / 1000)}s`)
  })

  await stage('board', async () => {
    const answered = async (what: string, until: () => Promise<boolean>) => {
      try {
        await expect.poll(until, { timeout: ANSWER_TIMEOUT_MS }).toBe(true)
      } catch {
        fail('board', `the engine did not answer ${what} within ${ANSWER_TIMEOUT_MS / 1000}s`)
      }
      if (await page.getByRole('alert').count()) {
        fail('board', `${await alertText()} after ${what}`)
      }
    }
    await page.getByRole('button', { name: 'Keep hand', exact: true }).click()
    // The action bar's Pass, as the GRE journeys press it (e2e/support/gre-acceptance.ts).
    const pass = page
      .locator('[data-board]')
      .getByRole('button', { name: /^(?:Pass|Next|End turn)$/ })
      .filter({ visible: true })
      .first()
    await answered(
      'Keep hand',
      async () =>
        (await page.getByRole('alert').count()) > 0 ||
        pass.isEnabled({ timeout: 500 }).catch(() => false),
    )
    const before = await boardState(page)
    await pass.click()
    await answered(
      'Pass',
      async () =>
        (await page.getByRole('alert').count()) > 0 || (await boardState(page)) !== before,
    )
    console.log(`passed priority once: ${before} -> ${await boardState(page)}`)
  })
})

test('a player signs in, pastes a deck and finds it saved', async ({ page }) => {
  const code = process.env['FORGE_WEB_TRIAL_CODE']
  test.skip(!code, 'only the trial copy of a release accepts a code that was not emailed')
  await isolate(page, [], [])
  await stage('account', async () => {
    await open(page, '/login?traffic=smoke')
    await signInWithCode(page, uniqueEmail('release'), code!)
    const name = 'Ezuri, Renegade Leader'
    await page.goto('/decks')
    await page.getByRole('button', { name: 'Import deck', exact: true }).click()
    await page
      .getByRole('textbox', { name: 'Paste your deck list' })
      .fill(`Commander\n1 ${name}\n\nDeck\n1 Llanowar Elves\n98 Forest`)
    const saved = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === '/api/decks' && response.request().method() === 'POST',
      { timeout: ANSWER_TIMEOUT_MS },
    )
    await page.getByRole('button', { name: 'Open', exact: true }).click()
    expect((await saved).ok(), `saving the deck answered ${(await saved).status()}`).toBe(true)
    await page.goto('/decks')
    await expect(page.getByRole('button', { name: `${name} 100 cards`, exact: true })).toBeVisible()
  })
})

// Card art stays out of uploaded media: only a masked screenshot of a failed run is kept.
test.afterEach(async ({ page }, testInfo) => {
  if (testInfo.status !== testInfo.expectedStatus) {
    await page
      .screenshot({ path: testInfo.outputPath('failure.png'), mask: [page.locator('img')] })
      .catch(() => undefined)
  }
})
