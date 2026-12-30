import assert from 'node:assert/strict'
import { devices, expect, type Page } from '@playwright/test'
import { launchEngineBrowser } from '../../tools/lib/engine-browser'
import { preview } from 'vite'
import { browserSmokeDiagnostics } from '../../tools/dev/browser-smoke-diagnostics'
import { CHALLENGE_PLAYS, playChallenge } from './challenge-plays'
import { openPuzzleEmbed } from '../support/puzzle-embed'
import {
  BROWSER_CHALLENGES,
  browserChallengePath,
  dailyBrowserChallengeId,
  dailyBrowserChallengePath,
} from '../../client/src/features/challenges/browser-challenges'

// Exercise the built static site without a login or game server.
const diagnostics = process.argv.includes('--smoke')
  ? browserSmokeDiagnostics('browser-smoke-output')
  : undefined
diagnostics?.stage('preview:start')
const server = await preview({ preview: { host: '127.0.0.1', port: 0, strictPort: true } })
diagnostics?.stage('browser:launch')
const browser = await launchEngineBrowser()
diagnostics?.stage('assets:verify', { browser: browser.version() })
const base = server.resolvedUrls!.local[0]!
const releaseResponse = await fetch(new URL('/browser-engine/release.json', base))
assert.equal(releaseResponse.status, 200)
assert.doesNotMatch(releaseResponse.headers.get('cache-control') ?? '', /immutable/)
const workerResponse = await fetch(
  new URL('/browser-engine/web/engine-wasm-worker.js?v=abcdef1', base),
)
assert.equal(workerResponse.status, 200)
assert.match(workerResponse.headers.get('cache-control') ?? '', /max-age=300/)
for (const challenge of BROWSER_CHALLENGES) {
  assert.equal((await fetch(new URL(`/challenges/${challenge.id}.pzl`, base))).status, 200)
}

async function open(page: Page, id: string): Promise<void> {
  diagnostics?.stage('navigation:start', { id })
  const response = await page.goto(new URL(browserChallengePath(id), base).href)
  diagnostics?.stage('navigation:response', { status: response?.status() })
  assert.equal(response?.status(), 200)
  await expect(page.locator('[data-board][data-turn="1"]')).toBeVisible({ timeout: 240_000 })
  diagnostics?.stage('board:ready')
  const puzzle = BROWSER_CHALLENGES.find((challenge) => challenge.id === id)!
  await expect(page.getByRole('region', { name: 'Puzzle objective' })).toContainText(puzzle.mission)
}

async function victory(page: Page): Promise<void> {
  diagnostics?.stage('victory:wait')
  await expect(page.getByRole('dialog').getByRole('heading', { name: 'Solved' })).toBeVisible({
    timeout: 60_000,
  })
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Retry' })).toBeVisible()
  await expect(page.getByRole('dialog').getByRole('link', { name: 'Puzzles' })).toHaveAttribute(
    'href',
    '/puzzles',
  )
  diagnostics?.stage('victory:confirmed')
}

async function solve(page: Page, id: string): Promise<void> {
  const play = CHALLENGE_PLAYS[id]
  assert(play, `No browser solution for ${id}`)
  diagnostics?.stage('solve:start', { id })
  await playChallenge(page, play.solution, (step) => diagnostics?.stage('step', { step }))
  await victory(page)
}

/**
 * Every bundled puzzle on a 390x844 touch screen: its solution ends Solved, then after Retry its
 * tempting wrong line ends Not solved yet. A puzzle that the wrong line also solves fails here.
 */
async function playEvery(): Promise<void> {
  const ids = BROWSER_CHALLENGES.map((challenge) => challenge.id)
  assert.deepEqual(
    Object.keys(CHALLENGE_PLAYS).sort(),
    [...ids].sort(),
    'CHALLENGE_PLAYS must cover every bundled puzzle',
  )
  for (const id of ids) {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      ...(browser.browserType().name() === 'firefox' ? {} : { isMobile: true, hasTouch: true }),
    })
    const page = await context.newPage()
    await open(page, id)
    const started = Date.now()
    await solve(page, id)
    const solvedMs = Date.now() - started
    await page.getByRole('dialog').getByRole('button', { name: 'Retry' }).click()
    await expect(page.locator('[data-board][data-turn="1"]')).toBeVisible({ timeout: 90_000 })
    const heading = await playChallenge(page, CHALLENGE_PLAYS[id]!.miss)
    assert.equal(heading, 'Not solved yet', `${id}: the wrong line must not solve the puzzle`)
    console.log(
      `${id}: solution solved, wrong line not solved (solved ${solvedMs} ms after the first tap)`,
    )
    await context.close()
  }
  console.log(
    `${ids.length} bundled puzzles: every solution wins and every wrong line loses at 390x844.`,
  )
}

async function qualify(): Promise<void> {
  const context = await browser.newContext()
  const page = await context.newPage()
  const workers: string[] = []
  page.on('worker', (worker) => workers.push(worker.url()))

  await page.goto(`${base}/play/game`)
  const dailyLink = page
    .getByRole('navigation', { name: 'Main navigation' })
    .getByRole('link', { name: 'Puzzles', exact: true })
  await expect(dailyLink).toHaveAttribute('href', '/puzzles')
  await dailyLink.click()
  await expect(page.getByRole('link', { name: 'Play daily puzzle' })).toHaveAttribute(
    'href',
    dailyBrowserChallengePath(),
  )
  expect(workers).toHaveLength(0)
  await page.screenshot({ path: 'test-results/daily-puzzle-new.png', fullPage: true })

  const dailyId = dailyBrowserChallengeId()
  await open(page, dailyId)
  await solve(page, dailyId)
  expect(workers).toHaveLength(1)
  await expect(page.locator('dialog:modal')).toHaveCount(0)
  await page.getByRole('dialog').getByRole('link', { name: 'Puzzles' }).click()
  await expect(page).toHaveURL(/\/puzzles$/)
  await expect(page.getByRole('link', { name: 'Replay daily' })).toHaveAttribute(
    'href',
    dailyBrowserChallengePath(),
  )
  await expect(page.getByRole('link', { name: /^Next:/ })).toBeVisible()
  await page.screenshot({ path: 'test-results/daily-puzzle-complete.png', fullPage: true })

  for (const challenge of BROWSER_CHALLENGES) {
    await open(page, challenge.id)
    await solve(page, challenge.id)
  }

  await open(page, BROWSER_CHALLENGES[0]!.id)
  await page.getByRole('button', { name: 'Pass turn' }).click()
  await expect(
    page.getByRole('dialog').getByRole('heading', { name: 'Not solved yet' }),
  ).toBeVisible({
    timeout: 60_000,
  })
  await expect(page.getByRole('region', { name: 'Puzzle objective' })).toContainText(
    'Deal 3 damage this turn',
  )
  await page.getByRole('dialog').getByRole('button', { name: 'Retry' }).click()
  await expect(page.locator('[data-board][data-turn="1"]')).toBeVisible({ timeout: 90_000 })
  await solve(page, BROWSER_CHALLENGES[0]!.id)

  await context.close()

  const errorContext = await browser.newContext()
  const errorPage = await errorContext.newPage()
  await errorPage.route('**/challenges/bolt-at-three-v1.pzl', (route) =>
    route.fulfill({ status: 503 }),
  )
  await errorPage.goto(new URL(browserChallengePath(BROWSER_CHALLENGES[0]!.id), base).href)
  await expect(errorPage.getByRole('alert')).toContainText('could not be loaded')
  await errorPage.unroute('**/challenges/bolt-at-three-v1.pzl')
  await errorPage.getByRole('button', { name: 'Try again' }).click()
  await expect(errorPage.locator('[data-board][data-turn="1"]')).toBeVisible({ timeout: 90_000 })
  await errorContext.close()

  // Firefox has no mobile emulation; it checks the phone-sized layout without touch metadata.
  const { isMobile: _isMobile, defaultBrowserType: _type, ...phoneLayout } = devices['iPhone 13']
  const phone = await browser.newContext(
    browser.browserType().name() === 'firefox' ? phoneLayout : devices['iPhone 13'],
  )
  const touchPage = await phone.newPage()
  await touchPage.goto(`${base}/play/game`)
  const puzzleLink = touchPage
    .getByRole('navigation', { name: 'Main navigation' })
    .getByRole('link', { name: 'Puzzles', exact: true })
  await expect(puzzleLink).toHaveAttribute('href', '/puzzles')
  await puzzleLink.click()
  await touchPage.getByRole('button', { name: 'All puzzles' }).click()
  await touchPage.getByRole('button', { name: 'Hard', exact: true }).click()
  await expect(
    touchPage.getByRole('region', { name: 'Puzzle library' }).getByRole('link'),
  ).toHaveCount(BROWSER_CHALLENGES.filter((p) => p.difficulty === 'Hard').length)
  assert.ok(
    (await touchPage.evaluate(() => document.documentElement.scrollWidth)) <=
      touchPage.viewportSize()!.width,
    'phone header overflows the viewport',
  )
  await touchPage.screenshot({ path: 'test-results/daily-puzzle-mobile.png', fullPage: true })
  await touchPage.getByRole('link', { name: 'Play daily puzzle' }).click()
  await expect(touchPage.locator('[data-board][data-turn="1"]')).toBeVisible({ timeout: 90_000 })
  await open(touchPage, BROWSER_CHALLENGES[0]!.id)
  await solve(touchPage, BROWSER_CHALLENGES[0]!.id)
  await phone.close()
  console.log(
    `Daily completion, ${BROWSER_CHALLENGES.length} browser-local wins, loss/retry, load-error recovery, and phone-sized win passed.`,
  )
}

async function qualifyEmbed(): Promise<void> {
  const context = await browser.newContext()
  try {
    const page = await context.newPage()
    let workers = 0
    page.on('worker', () => workers++)
    const id = 'open-mana-v1'
    const iframe = await openPuzzleEmbed(page, id, base)
    await expect(iframe).toHaveAttribute('data-phase', 'ready', { timeout: 90_000 })
    await expect(iframe).toHaveAttribute('data-loading', 'true')
    const frame = (await iframe.elementHandle())!
    const position = (await frame.contentFrame())!
    const firstOffer = position
      .getByRole('button', { name: 'Cast Defense Grid', exact: true })
      .first()
    await expect(position.getByRole('button', { name: 'Board options' })).toHaveCount(0)
    await firstOffer.click()
    await expect(firstOffer).toBeHidden()
    await page.getByRole('button', { name: 'Start over' }).click()
    await expect(firstOffer).toBeVisible()
    await expect(iframe).toHaveAttribute('data-phase', 'ready')
    assert.equal(workers, 1, 'restart uses the existing worker')
    assert.equal(await playChallenge(position, CHALLENGE_PLAYS[id]!.solution), 'Solved')
    await position.getByRole('button', { name: 'Back to article' }).click()
    await expect(iframe).toHaveCount(0)

    const flagged = await context.newPage()
    const bundled = await openPuzzleEmbed(flagged, 'lead-from-the-front-v1', base)
    // The shared-link validator rejects this bundled puzzle's opening counters.
    await expect(bundled).toHaveAttribute('data-phase', 'ready', { timeout: 90_000 })
    await expect(
      bundled.contentFrame().getByRole('button', { name: 'Cast Scale Up' }).first(),
    ).toBeVisible()
    console.log('Embedded board loads, reuses its worker on restart, ends and returns to its host.')
  } finally {
    await context.close()
  }
}

try {
  if (process.argv.includes('--smoke')) {
    const context = await browser.newContext()
    const page = await context.newPage()
    diagnostics?.attach(page)
    await open(page, 'grow-for-lethal-v1')
    await solve(page, 'grow-for-lethal-v1')
    diagnostics?.stage('context:close')
    await context.close()
    diagnostics?.stage('complete')
    console.log('Browser-local cast, creature target, combat, and victory passed.')
  } else if (process.argv.includes('--embed')) {
    await qualifyEmbed()
  } else if (process.argv.includes('--plays')) {
    await playEvery()
  } else {
    await qualify()
  }
} catch (error) {
  diagnostics?.error(error)
  await diagnostics?.capture('failure')
  throw error
} finally {
  diagnostics?.close()
  await browser.close()
  server.httpServer.close()
}
