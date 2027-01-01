import { managedPorts } from '../../tools/lib/playwright-ports'
import { expect, test, type Route } from '@playwright/test'

test.use({ baseURL: `http://127.0.0.1:${managedPorts({ preview: 15164 }).preview}` })

// Boot and recovery must work before the game runtime is available.
test.beforeEach(async ({ context }) => {
  await context.route('**/browser-engine/**', (route) => route.abort())
})

test('a rendering crash shows a recovery screen that reloads the app', async ({
  page,
}, testInfo) => {
  // The next DOM removal React makes fails, as it does when something outside the app has
  // already moved the node; the root error boundary must then show a way back.
  await page.addInitScript(() => {
    const removeChild = Node.prototype.removeChild
    Node.prototype.removeChild = function <T extends Node>(this: Node, child: T): T {
      if ((window as { __failNextRemoval?: boolean }).__failNextRemoval) {
        ;(window as { __failNextRemoval?: boolean }).__failNextRemoval = false
        throw new DOMException(
          'The node to be removed is not a child of this node.',
          'NotFoundError',
        )
      }
      return removeChild.call(this, child) as T
    }
  })
  await page.goto('/about')
  // The built page shows a static introduction with its own home link until the app
  // mounts; only the mounted page's link proves React renders it.
  const home = page.getByRole('link', { name: 'Forge Web home', exact: true })
  await expect(home).toBeVisible()
  // Armed by the click itself, so no other removal takes the failure first.
  await home.evaluate((link) => {
    link.addEventListener(
      'click',
      () => {
        ;(window as { __failNextRemoval?: boolean }).__failNextRemoval = true
      },
      { capture: true, once: true },
    )
  })
  await home.click()

  await expect(page.getByRole('heading', { name: 'Something went wrong' })).toBeVisible()
  await page.screenshot({ path: testInfo.outputPath('app-crash-recovery.png') })
  await page.getByRole('button', { name: 'Reload page', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Something went wrong' })).toHaveCount(0)
  await expect(page.getByRole('heading', { name: 'Play Magic in your browser' })).toBeVisible()
})

test('first paint with JavaScript shows neither the static introduction nor a skip link', async ({
  page,
  browser,
}, testInfo) => {
  // App scripts held unanswered keep the page at the paint before the app mounts.
  const held: Route[] = []
  await page.route(/\/assets\/.+\.js$/, (route) => void held.push(route))
  for (const [path, heading] of [
    ['/', 'Play Magic in your browser'],
    ['/play/game', 'New game'],
  ] as const) {
    await page.goto(path, { waitUntil: 'commit' })
    await expect(page.locator('.public-static h1')).toHaveText(heading)
    await expect(page.locator('.public-static')).toBeHidden()
    await expect(page.getByRole('link')).toHaveCount(0)
    await page.keyboard.press('Tab')
    await expect(page.getByText('Skip to content')).toHaveCount(0)
    await page.screenshot({
      path: testInfo.outputPath(`first-paint${path.replaceAll('/', '-')}.png`),
    })
  }
  // The not-found page is what the app shows there too, so it stays readable.
  await page.goto('/no-such-page', { waitUntil: 'commit' })
  await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible()
  await page.unrouteAll({ behavior: 'ignoreErrors' })
  await Promise.all(held.map((route) => route.abort().catch(() => undefined)))
  // Crawlers, visitors without JavaScript and browsers that cannot load the app read it.
  for (const options of [{ javaScriptEnabled: false }, { javaScriptEnabled: true }]) {
    const context = await browser.newContext(options)
    const reader = await context.newPage()
    await reader.route(/\/assets\/.+\.js$/, (route) => route.abort())
    await reader.goto(new URL('/', page.url()).href)
    await expect(reader.getByRole('heading', { name: 'Play Magic in your browser' })).toBeVisible()
    await expect(reader.getByRole('link', { name: 'Sign in', exact: true })).toBeVisible()
    await context.close()
  }
})

// A missing chunk or stylesheet must not trap players in a reload loop. Only the
// built page exercises Vite's preload failures and the browser's real navigations.
for (const extension of ['js', 'css']) {
  test(`built application recovers from failed ${extension} preload on explicit refresh`, async ({
    page,
  }, testInfo) => {
    let navigations = 0
    page.on('framenavigated', (frame) => {
      if (frame === page.mainFrame()) {
        navigations++
      }
    })
    for (const chunk of extension === 'js' ? ['mount', 'validation'] : ['mount']) {
      const startedAt = navigations
      let failedRequests = 0
      const asset = new RegExp(`/assets/${chunk}-[^/]+\\.${extension}$`)
      await page.route(asset, (route) => {
        failedRequests++
        return route.abort('failed')
      })
      await page.goto('/about')
      const failure = page.getByRole('heading', { name: 'Forge Web could not load' })
      const refresh = page.getByRole('button', { name: 'Refresh page' })
      await expect(failure).toBeVisible()
      await expect(page.getByRole('alert')).toContainText('Forge Web could not load')
      await expect(refresh).toBeEnabled()
      expect(failedRequests).toBeGreaterThan(0)
      await page.waitForTimeout(1000)
      await expect(failure).toBeVisible()
      expect(navigations).toBe(startedAt + 1)
      const assetName = chunk === 'mount' ? extension : chunk
      await page.screenshot({ path: testInfo.outputPath(`bootstrap-${assetName}-recovery.png`) })
      await page.unroute(asset)
      await refresh.click()
      await expect(page.getByRole('link', { name: 'Forge Web home', exact: true })).toBeVisible()
      await expect(failure).toHaveCount(0)
      await expect(page.getByRole('heading', { name: 'About Forge Web' })).toBeVisible()
      expect(navigations).toBe(startedAt + 2)
    }
  })
}
