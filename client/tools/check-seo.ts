import assert from 'node:assert/strict'
import { chromium, expect } from '@playwright/test'
import { fileURLToPath } from 'node:url'
import { preview } from 'vite'
import { stubCardIndex } from '../../e2e/support/card-index'
import { pageMeta, PUBLIC_META } from '../src/app/seo'
import { CHANGELOG_FOCUS } from '../src/features/changelog/ChangelogPage'

// An external URL lets the same checks exercise the production edge config.
// The fixture is what tools/release/release_notes.py renders; its tests compare the two.
process.env['CHANGELOG_ENTRIES'] ??= fileURLToPath(
  new URL('./fixtures/changelog-entries.html', import.meta.url),
)
const externalUrl = process.env['SEO_BASE_URL']
const server = externalUrl
  ? null
  : await preview({ preview: { host: '127.0.0.1', port: 0, strictPort: true, proxy: {} } })
const base = externalUrl ?? server!.resolvedUrls!.local[0]!
const browser = await chromium.launch({ channel: 'chromium' })

/** The changelog's card names, against a card index with one card. */
async function checkCardPreviews(): Promise<void> {
  for (const viewport of [
    { width: 1280, height: 800 },
    { width: 390, height: 760 },
  ]) {
    const context = await browser.newContext({ viewport, hasTouch: viewport.width < 900 })
    const engineRequests: string[] = []
    let workers = 0
    const files = await stubCardIndex(context, (path) => engineRequests.push(path))
    const page = await context.newPage()
    page.on('worker', () => workers++)
    await page.goto(new URL('/changelog', base).href)
    const name = page.getByRole('button', { name: 'Test Bolt' })
    await expect(name).toHaveCount(2)
    await expect(page.getByRole('button', { name: "Nobody's Card" })).toBeVisible()
    await page.waitForLoadState('networkidle')
    assert.deepEqual(engineRequests, [], 'opening the changelog loads no card index')

    const card = page.getByRole('complementary', { name: 'Test Bolt inspection' })
    if (viewport.width < 900) {
      await name.first().tap()
      await expect(card).toBeInViewport({ ratio: 1 })
      assert.ok((await card.boundingBox())!.width >= 200, 'the preview is large enough to read')
      await page.getByRole('heading', { level: 1 }).tap()
      await expect(card).toHaveCount(0)
    } else {
      await name.first().hover()
      await expect(card).toBeInViewport({ ratio: 1 })
      await page.mouse.move(0, 0)
      await expect(card).toHaveCount(0)
      await name.first().focus()
      await expect(card).toBeInViewport({ ratio: 1 })
      await page.keyboard.press('Escape')
      await expect(card).toHaveCount(0)
      await page.keyboard.press('Enter')
      await expect(card).toBeInViewport({ ratio: 1 })
      await page.keyboard.press('Tab')
      await expect(name.last()).toBeFocused()
      await expect(card).toBeInViewport({ ratio: 1 })
    }
    // A name the index does not have is plain text from the first look on.
    await expect(page.getByRole('button', { name: "Nobody's Card" })).toHaveCount(0)
    await expect(page.getByText("Nobody's Card")).toBeVisible()
    assert.deepEqual(
      engineRequests.toSorted(),
      ['/browser-engine/release.json', ...files].toSorted(),
      'a preview loads the card index and nothing else of the engine',
    )
    assert.equal(workers, 0, 'a preview starts no engine')
    await context.close()
  }
}

try {
  const context = await browser.newContext({ javaScriptEnabled: false })
  const page = await context.newPage()
  for (const [path, meta] of Object.entries(PUBLIC_META)) {
    const response = await page.goto(new URL(path, base).href)
    assert.equal(response?.status(), 200, path)
    await expect(page).toHaveTitle(meta.title)
    await expect(page.locator('link[rel="canonical"]')).toHaveCount(1)
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', meta.canonical!)
    await expect(page.locator('meta[name="description"]')).toHaveAttribute(
      'content',
      meta.description,
    )
    await expect(page.locator('meta[property="og:url"]')).toHaveAttribute(
      'content',
      meta.canonical!,
    )
    await expect(page.locator('meta[property="og:image"]')).toHaveAttribute(
      'content',
      /og-image\.png$/,
    )
    await expect(page.locator('meta[name="robots"]')).not.toHaveAttribute('content', /noindex/)
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    if (path === '/about') {
      await expect(page.getByRole('link', { name: 'blog', exact: true })).toHaveAttribute(
        'href',
        'https://forgeweb.app/blog/',
      )
    }
  }
  await page.goto(new URL('/changelog', base).href)
  await expect(page.getByText(CHANGELOG_FOCUS, { exact: true })).toBeVisible()
  assert.ok((await page.locator('.changelog-day li').count()) > 0, 'changelog entries without JS')
  await expect(page.locator('.changelog-day li').first()).toBeVisible()
  const oldestDay = await page.locator('.changelog-day').last().getAttribute('id')
  await page.goto(new URL(`/changelog#${oldestDay}`, base).href)
  await expect(page.locator(`[id="${oldestDay}"]`)).toBeInViewport()
  const entriesFile = await page.goto(new URL('/changelog-entries.html', base).href)
  assert.equal(entriesFile?.status(), 404)
  for (const [path, status] of [
    ['/challenge/bolt-at-three-v1', 200],
    ['/login', 200],
    ['/decks', 200],
    ['/decks/test-deck', 200],
    ['/match/test', 200],
    ['/challenge/random', 200],
    ['/challenge/123e4567-e89b-42d3-a456-426614174000', 200],
    ['/play/game', 200],
    ['/play/limited', 200],
    ['/play/table', 200],
    ['/play/friend#0123456789abcdef0123456789abcdef', 404],
    ['/play/position', 200],
    ['/challenges/random', 404],
    ['/challenges', 404],
    ['/challenges/bolt-face', 404],
    ['/challenges/bolt-face/', 404],
    ['/challenges/bolt-face.html', 404],
    ['/challenges/bolt-at-three-v1.pzl', 404],
    ['/missing', 404],
    ['/missing.html', 404],
    ['/missing.png', 404],
    ['/play/replay', 404],
    ['/dev/board', 404],
    ['/challenges/missing', 404],
    ['/challenges/toString', 404],
    ['/challenge/missing', 200],
    ['/challenge/not/a-slug', 404],
    ['/_puzzle-preview/bolt-at-three-v1', 404],
    ['/internal/puzzle-preview/bolt-at-three-v1', 404],
    ['/private.html', 404],
    ['/challenge.html', 404],
    ['/seo-routes.conf', 404],
  ] as const) {
    const response = await page.goto(new URL(path, base).href)
    assert.equal(response?.status(), status, path)
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/)
    await expect(page.locator('link[rel="canonical"]')).toHaveCount(0)
    if (status === 200 && path.startsWith('/challenge/')) {
      const { title, description } = pageMeta(
        'browser-challenge',
        externalUrl && path === '/challenge/bolt-at-three-v1'
          ? { name: 'Bolt at Three', mission: 'Deal 3 damage this turn' }
          : undefined,
      )
      assert.equal(response?.headers()['cache-control'], 'no-store', path)
      await expect(page).toHaveTitle(title)
      await expect(page.locator('head title')).toHaveCount(1)
      for (const selector of ['meta[property="og:title"]', 'meta[name="twitter:title"]']) {
        await expect(page.locator(selector)).toHaveAttribute('content', title)
      }
      for (const selector of [
        'meta[name="description"]',
        'meta[property="og:description"]',
        'meta[name="twitter:description"]',
      ]) {
        await expect(page.locator(selector)).toHaveAttribute('content', description)
      }
      await expect(page.locator('meta[property="og:image"]')).toHaveAttribute(
        'content',
        'https://forgeweb.app/og-image.png',
      )
    }
    if (status === 404) {
      await expect(page.getByRole('heading', { name: 'Page not found' })).toHaveCSS(
        'font-family',
        /DM Sans/,
      )
      await expect(page.getByRole('link', { name: 'Go to the home page', exact: true })).toHaveCSS(
        'background-color',
        'rgb(235, 148, 124)',
      )
    }
  }
  for (const [path, target] of [
    ['/about/', '/about'],
    ['/about.html', '/about'],
    ['/privacy.html', '/privacy'],
    ['/index.html', '/'],
  ]) {
    const response = await fetch(new URL(`${path}?source=seo`, base), { redirect: 'manual' })
    assert.equal(response.status, 308, path)
    assert.equal(new URL(response.headers.get('location')!, base).pathname, target)
    assert.equal(new URL(response.headers.get('location')!, base).search, '?source=seo')
  }
  for (const path of ['/watch', '/watch/', '/watch/krenko-v-atraxa-v1']) {
    const response = await fetch(new URL(path, base), { redirect: 'manual' })
    assert.equal(response.status, 308, path)
    assert.equal(new URL(response.headers.get('location')!, base).pathname, '/', path)
  }
  for (const path of [
    '/roadmap',
    '/roadmap/',
    '/roadmap?source=seo',
    '/roadmap.html',
    '/roadmap.html?source=seo',
  ]) {
    const response = await fetch(new URL(path, base), { redirect: 'manual' })
    assert.equal(response.status, 308, path)
    const location = new URL(response.headers.get('location')!, base)
    assert.equal(location.pathname, '/changelog', path)
    if (path.includes('?')) {
      assert.equal(location.search, '?source=seo', path)
    }
  }
  const roadmap = await page.goto(new URL('/roadmap', base).href)
  assert.equal(roadmap?.status(), 200)
  assert.equal(new URL(page.url()).pathname, '/changelog')
  await expect(page.getByRole('heading', { name: 'Changelog', exact: true })).toBeVisible()
  const xml = await (await fetch(new URL('/sitemap.xml', base))).text()
  assert.deepEqual(
    [...xml.matchAll(/<loc>(.*?)<\/loc>/g)].map((match) => match[1]),
    Object.values(PUBLIC_META).map((meta) => meta.canonical),
  )
  assert.ok(!xml.includes('/roadmap'), 'sitemap has no roadmap URL')
  const robots = await (await fetch(new URL('/robots.txt', base))).text()
  assert.ok(robots.includes('Sitemap: https://forgeweb.app/sitemap.xml'))
  assert.ok(robots.includes('Sitemap: https://forgeweb.app/blog/sitemap-index.xml'))
  assert.ok(!robots.includes('Disallow:'))
  for (const asset of ['/og-image.png', '/icon-512.png', '/favicon.ico', '/manifest.webmanifest']) {
    const response = await fetch(new URL(asset, base))
    assert.equal(response.status, 200, asset)
    assert.ok(!response.headers.get('content-type')?.includes('text/html'), asset)
  }
  await context.close()

  const interactive = await browser.newContext()
  await interactive.route('**/*', async (route) => {
    const url = new URL(route.request().url())
    if (url.origin !== new URL(base).origin) {
      return route.fulfill({
        contentType: route.request().resourceType() === 'stylesheet' ? 'text/css' : 'text/plain',
        body: '',
      })
    }
    if (url.pathname === '/api/friends/availability') {
      return route.fulfill({ json: { enabled: true } })
    }
    if (url.pathname.startsWith('/api/')) {
      return route.fulfill({ status: 503, contentType: 'application/json', body: '{}' })
    }
    return route.continue()
  })
  const app = await interactive.newPage()
  const errors: string[] = []
  app.on('pageerror', (error) => errors.push(error.message))
  await app.goto(base)
  await expect(
    app.getByRole('heading', { name: 'Play Magic in your browser', exact: true }),
  ).toBeVisible()
  // The narrowest replay must leave room for both actions beside the phase track.
  await app.setViewportSize({ width: 920, height: 590 })
  const phases = app.getByRole('navigation', { name: 'Turn phases' })
  const friend = app.getByRole('link', { name: 'Play with a friend' })
  const play = app.getByRole('link', { name: 'Play a game', exact: true })
  await expect(phases).toBeVisible()
  await expect(friend).toBeVisible()
  // The phase rail is visible on the placeholder, before the four-seat layout loads.
  const replay = app.getByRole('region', { name: 'Continuous gameplay' })
  await expect(replay.locator('[data-tabletop="pod"]')).toBeVisible()
  await app.evaluate(() => document.fonts.ready)
  const track = await phases.boundingBox()
  const action = await friend.boundingBox()
  assert.ok(
    track && action && track.x + track.width < action.x && action.y < track.y + track.height,
  )
  const topInset = 24
  const setTopInset = (pixels: number) =>
    app.getByRole('banner').evaluate((header, inset) => {
      header.parentElement!.style.setProperty('--public-safe-top', `${inset}px`)
    }, pixels)
  await setTopInset(topInset)
  assert.equal((await friend.boundingBox())!.y, action.y + topInset)
  assert.equal((await phases.boundingBox())!.y, track.y + topInset)
  await setTopInset(0)

  await app.setViewportSize({ width: 320, height: 568 })
  await expect(app.getByRole('img', { name: 'A Commander game in Forge Web' })).toBeVisible()
  await expect(friend).toBeHidden()
  const brand = app.getByRole('link', { name: 'Forge Web home' })
  await expect(brand.getByText('Web', { exact: true })).toBeVisible()
  const puzzles = app
    .getByRole('navigation', { name: 'Main navigation' })
    .getByRole('link', { name: 'Puzzles' })
  await expect(puzzles).toHaveAttribute('href', '/puzzles')
  for (const link of [brand, puzzles, play]) {
    await expect(link).toBeInViewport({ ratio: 1 })
    await link.click({ trial: true })
  }
  const still = app.getByRole('img', { name: 'A Commander game in Forge Web' })
  const playTop = (await play.boundingBox())!.y
  const stillTop = (await still.boundingBox())!.y
  await setTopInset(topInset)
  assert.equal((await play.boundingBox())!.y, playTop + topInset)
  assert.equal((await still.boundingBox())!.y, stillTop + topInset)
  assert.equal((await play.boundingBox())!.height, 44)
  await play.click({ trial: true })
  await setTopInset(0)
  const commanderLink = app.getByRole('link', { name: 'four-player Commander', exact: true })
  await expect(commanderLink).toBeInViewport()
  await commanderLink.press('Enter')
  await expect(app).toHaveURL(/\/commander$/)
  await expect(app.getByRole('heading', { name: 'Play Commander online' })).toBeVisible()
  await expect(app).toHaveTitle(PUBLIC_META['/commander']!.title)
  await expect(app.locator('link[rel="canonical"]')).toHaveAttribute(
    'href',
    'https://forgeweb.app/commander',
  )
  for (const link of [
    app.getByRole('link', { name: 'Play solo', exact: true }),
    app.getByRole('link', { name: 'Invite friends', exact: true }),
  ]) {
    await expect(link).toBeInViewport({ ratio: 1 })
    await link.click({ trial: true })
  }
  await app.getByRole('link', { name: 'Play solo', exact: true }).click()
  await expect(app).toHaveURL(/\/play\/game\?players=4$/)
  await expect(app.getByRole('button', { name: 'Four players', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await expect(app.getByText('3 computer opponents', { exact: false })).toBeVisible()
  await app.getByRole('button', { name: 'Duel', exact: true }).click()
  await expect(app).toHaveURL(/\/play\/game$/)
  await expect(app.getByRole('button', { name: 'Duel', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await app.goto(new URL('/about#commander', base).href)
  const commanderHeading = app.getByRole('heading', { name: 'Four-player Commander', exact: true })
  await expect(commanderHeading).toBeInViewport()
  await expect(commanderHeading).toBeFocused()
  await app.keyboard.press('Tab')
  await expect(app.getByRole('link', { name: 'game setup', exact: true })).toBeFocused()
  await expect(app.locator('link[rel="canonical"]')).toHaveAttribute(
    'href',
    'https://forgeweb.app/about',
  )
  await expect(app.locator('meta[property="og:title"]')).toHaveAttribute(
    'content',
    await app.title(),
  )
  await expect(app.getByRole('link', { name: 'Play a game', exact: true })).toHaveAttribute(
    'href',
    '/play/game',
  )
  await app.setViewportSize({ width: 1280, height: 720 })
  await app.goto(new URL('/login', base).href)
  await expect(app.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/)
  await expect(app.locator('link[rel="canonical"]')).toHaveCount(0)
  await expect(app.locator('meta[property="og:url"]')).toHaveCount(0)
  await app.getByRole('link', { name: 'Back', exact: true }).click()
  await expect(app.locator('meta[name="robots"]')).not.toHaveAttribute('content', /noindex/)
  await expect(app.locator('link[rel="canonical"]')).toHaveCount(1)
  await expect(app.locator('link[rel="canonical"]')).toHaveAttribute(
    'href',
    'https://forgeweb.app/',
  )
  await app.getByRole('link', { name: 'About', exact: true }).click()
  await expect(app.getByRole('link', { name: /challenge/i })).toHaveCount(0)
  // The link opens a new tab, so a game running in this one survives.
  const changelogTab = app.waitForEvent('popup')
  await app.getByRole('link', { name: 'changelog', exact: true }).click()
  const changelog = await changelogTab
  await expect(changelog).toHaveURL(/\/changelog$/)
  // app.css sizes #app differently in this range; the page must still scroll to a linked day.
  await changelog.setViewportSize({ width: 960, height: 600 })
  await changelog.goto('about:blank')
  await changelog.goto(new URL(`/changelog#${oldestDay}`, base).href)
  await expect(changelog.locator('.public-static')).toHaveCount(0)
  await expect(changelog.locator(`[id="${oldestDay}"] li`).first()).toBeInViewport()
  await changelog.close()
  await checkCardPreviews()
  const withoutPreviews = await browser.newPage()
  await withoutPreviews.route('**/CardPreviews-*.js', (route) => route.abort())
  const previewsFailed = withoutPreviews.waitForEvent('requestfailed', (request) =>
    request.url().includes('/CardPreviews-'),
  )
  await withoutPreviews.goto(new URL('/changelog', base).href)
  await previewsFailed
  await withoutPreviews.waitForLoadState('networkidle')
  await expect(withoutPreviews.locator('.changelog-day li').first()).toBeVisible()
  await withoutPreviews.close()
  for (const path of ['/challenges', '/challenges/random', '/challenges/bolt-face']) {
    const response = await app.goto(new URL(path, base).href)
    assert.equal(response?.status(), 404)
    await expect(app.getByRole('heading', { name: 'Page not found' })).toBeVisible()
  }
  const missing = await app.goto(new URL('/missing', base).href)
  assert.equal(missing?.status(), 404)
  await expect(app.getByRole('heading', { name: 'Page not found' })).toBeVisible()
  await app.getByRole('link', { name: 'Go to the home page', exact: true }).click()
  await expect(
    app.getByRole('heading', { name: 'Play Magic in your browser', exact: true }),
  ).toBeVisible()
  // Choosing a deck changes where returning players start, so check the guest routes first.
  await app.goto(new URL('/about', base).href)
  await app.getByRole('link', { name: 'Paste your deck list' }).click()
  await expect(app).toHaveURL(/\/playtest$/)
  const list = app.getByRole('textbox', { name: 'Deck list' })
  await expect(list).not.toBeFocused()
  await app.setViewportSize({ width: 844, height: 390 })
  const starter = app.getByRole('button', { name: /Try Giada/ })
  await starter.scrollIntoViewIfNeeded({ timeout: 3000 })
  await expect(starter).toBeInViewport({ ratio: 1 })
  await starter.click()
  await expect(app).toHaveURL(/\/play\/game\?players=4$/)
  await expect(app.getByRole('group', { name: 'Your deck' })).toContainText('Giada')
  assert.deepEqual(errors, [])
  console.log(
    'SEO checks passed: initial HTML, sitemap, assets, redirects, HTTP 404s and client navigation.',
  )
} finally {
  await browser.close()
  await new Promise<void>((resolve, reject) =>
    server ? server.httpServer.close((error) => (error ? reject(error) : resolve())) : resolve(),
  )
}
