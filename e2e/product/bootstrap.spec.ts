import { managedPorts } from '../../scripts/lib/playwright-ports'
import { expect, test } from '@playwright/test'

test.use({ baseURL: `http://127.0.0.1:${managedPorts({ preview: 15164 }).preview}` })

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
  const home = page.getByRole('link', { name: 'Back to the live table', exact: true })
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
  await expect(page.getByRole('heading', { name: 'Play your next game.' })).toBeVisible()
})

test('first paint with JavaScript shows neither the static introduction nor a skip link', async ({
  page,
  browser,
}, testInfo) => {
  // Blocked app scripts freeze the page at the paint before the app mounts.
  await page.route(/\/assets\/.+\.js$/, (route) => route.abort())
  for (const [path, heading] of [
    ['/', 'Play Magic: The Gathering in your browser'],
    ['/play/game', 'New game'],
  ] as const) {
    await page.goto(path, { waitUntil: 'domcontentloaded' })
    await expect(page.locator('html')).toHaveClass(/\bjs\b/)
    await expect(page.locator('.public-static h1')).toHaveText(heading)
    await expect(page.locator('.public-static')).toBeHidden()
    await expect(page.getByText(heading)).toBeHidden()
    await expect(page.getByRole('link')).toHaveCount(0)
    await page.keyboard.press('Tab')
    await expect(page.getByText('Skip to content')).toHaveCount(0)
    await page.screenshot({
      path: testInfo.outputPath(`first-paint${path.replaceAll('/', '-')}.png`),
    })
  }
  const noScript = await browser.newContext({ javaScriptEnabled: false })
  const reader = await noScript.newPage()
  await reader.goto(new URL('/', page.url()).href)
  await expect(
    reader.getByRole('heading', { name: 'Play Magic: The Gathering in your browser' }),
  ).toBeVisible()
  await expect(reader.getByRole('link', { name: 'Sign in', exact: true })).toBeVisible()
  await noScript.close()
})

for (const extension of ['js', 'css']) {
  test(`built application recovers from failed ${extension} preload on explicit refresh`, async ({
    page,
  }, testInfo) => {
    let navigations = 0
    let failedRequests = 0
    page.on('framenavigated', (frame) => {
      if (frame === page.mainFrame()) {
        navigations++
      }
    })
    const asset = new RegExp(`/assets/mount-[^/]+\\.${extension}$`)
    await page.route(asset, (route) => {
      failedRequests++
      return route.abort('failed')
    })
    await page.goto('/about')
    await expect(page.getByRole('alert')).toContainText('Forge Web could not load')
    await expect(page.getByRole('button', { name: 'Refresh page' })).toBeEnabled()
    expect(failedRequests).toBeGreaterThan(0)
    await page.waitForTimeout(1000)
    expect(navigations).toBe(1)
    await page.screenshot({ path: testInfo.outputPath(`bootstrap-${extension}-recovery.png`) })
    await page.unroute(asset)
    await page.getByRole('button', { name: 'Refresh page' }).click()
    await expect(page.getByRole('alert')).toHaveCount(0)
    await expect(page.getByRole('heading', { name: /A seat at the table/ })).toBeVisible()
    expect(navigations).toBe(2)
  })
}
