import assert from 'node:assert/strict'
import { chromium, expect } from '@playwright/test'
import { fileURLToPath } from 'node:url'
import { preview } from 'vite'
import { PUBLIC_META } from '../src/app/seo'
import {
  BROWSER_CHALLENGES,
  browserChallengePath,
} from '../src/features/challenges/browser-challenges'

// An external URL lets the same checks exercise the production edge config.
// The fixture is what tools/release/release_notes.py renders; its tests compare the two.
process.env['CHANGELOG_ENTRIES'] ??= fileURLToPath(
  new URL('./fixtures/changelog-entries.html', import.meta.url),
)
const externalUrl = process.env['SEO_BASE_URL']
const server = externalUrl
  ? null
  : await preview({ preview: { host: '127.0.0.1', port: 0, strictPort: true } })
const base = externalUrl ?? server!.resolvedUrls!.local[0]!
const browser = await chromium.launch({ channel: 'chromium' })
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
  }
  await page.goto(new URL('/changelog', base).href)
  assert.ok((await page.locator('.changelog-day li').count()) > 0, 'changelog entries without JS')
  await expect(page.locator('.changelog-day li').first()).toBeVisible()
  const oldestDay = await page.locator('.changelog-day').last().getAttribute('id')
  const foldedDay = await page.locator('.changelog-day:has(details)').first().getAttribute('id')
  await page.goto(new URL(`/changelog#${oldestDay}`, base).href)
  await expect(page.locator(`[id="${oldestDay}"]`)).toBeInViewport()
  const entriesFile = await page.goto(new URL('/changelog-entries.html', base).href)
  assert.equal(entriesFile?.status(), 404)
  for (const [path, status] of [
    ...BROWSER_CHALLENGES.map((challenge) => [browserChallengePath(challenge.id), 200] as const),
    ['/login', 200],
    ['/decks', 200],
    ['/decks/test-deck', 200],
    ['/match/test', 200],
    ['/challenge/random', 200],
    ['/challenge/123e4567-e89b-42d3-a456-426614174000', 200],
    ['/play/game', 200],
    ['/play/limited', 200],
    ['/play/table', 200],
    ['/challenges/random', 404],
    ['/challenges', 404],
    ['/challenges/bolt-face', 404],
    ['/challenges/bolt-face/', 404],
    ['/challenges/bolt-face.html', 404],
    ['/missing', 404],
    ['/missing.html', 404],
    ['/missing.png', 404],
    ['/play/replay', 404],
    ['/dev/board', 404],
    ['/challenges/missing', 404],
    ['/challenges/toString', 404],
    ['/challenge/missing', 404],
    ['/private.html', 404],
    ['/seo-routes.conf', 404],
  ] as const) {
    const response = await page.goto(new URL(path, base).href)
    assert.equal(response?.status(), status, path)
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/)
    await expect(page.locator('link[rel="canonical"]')).toHaveCount(0)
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
    ['/index.html', '/'],
  ]) {
    const response = await fetch(new URL(`${path}?source=seo`, base), { redirect: 'manual' })
    assert.equal(response.status, 308, path)
    assert.equal(new URL(response.headers.get('location')!, base).pathname, target)
    assert.equal(new URL(response.headers.get('location')!, base).search, '?source=seo')
  }
  const xml = await (await fetch(new URL('/sitemap.xml', base))).text()
  assert.deepEqual(
    [...xml.matchAll(/<loc>(.*?)<\/loc>/g)].map((match) => match[1]),
    Object.values(PUBLIC_META).map((meta) => meta.canonical),
  )
  const robots = await (await fetch(new URL('/robots.txt', base))).text()
  assert.ok(robots.includes('Sitemap: https://forgeweb.app/sitemap.xml'))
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
  await app.getByRole('link', { name: 'About', exact: true }).click()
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
  await app.getByRole('link', { name: 'Sign in to save decks', exact: true }).click()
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
  const folded = changelog.locator(`[id="${foldedDay}"]`)
  await expect(folded.locator('details li').first()).toBeHidden()
  await folded.locator('.changelog-date').click()
  await expect(changelog).toHaveURL(new RegExp(`#${foldedDay}$`))
  await expect(folded.locator('details li').first()).toBeVisible()
  await changelog.goto('about:blank')
  await changelog.goto(new URL(`/changelog#${foldedDay}`, base).href)
  await expect(changelog.locator('.public-static')).toHaveCount(0)
  await expect(folded.locator('details li').first()).toBeVisible()
  await changelog.close()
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
