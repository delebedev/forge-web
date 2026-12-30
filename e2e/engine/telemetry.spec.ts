import { managedPorts } from '../../tools/lib/playwright-ports'
import { expect, test, type Route } from '@playwright/test'
import { writeFile } from 'node:fs/promises'
import { ENGINE_WORKER } from '../support/engine-worker'
import { uniqueEmail } from '../support/sign-in'
import { mirrorDeck } from '../support/choose-deck'

test('browser failure reaches actual Umami and Better Stack sinks', async ({ page }, info) => {
  test.skip(process.env['BROWSER_ENGINE_LIVE_TELEMETRY'] !== '1')
  test.setTimeout(360_000)
  // The page reports through `/api/errors`, which forwards only with the build's DSN configured.
  expect(info.config.metadata['reportingDsn'], 'Set VITE_SENTRY_DSN for the live run').toBeTruthy()
  const browserLifecycleStages: string[] = []
  const umamiStatuses: number[] = []
  let errorReportStatus: number | null = null
  page.on('request', (request) => {
    if (request.url().startsWith('https://a.forgeweb.app/api/send')) {
      try {
        const body = request.postDataJSON() as {
          payload?: { name?: string; data?: { stage?: string } }
        }
        if (body.payload?.name === 'browser-lifecycle' && body.payload.data?.stage) {
          browserLifecycleStages.push(body.payload.data.stage)
        }
      } catch {
        // Pageviews and identification requests need not have event-shaped bodies.
      }
    }
  })
  page.on('response', (response) => {
    if (response.url().startsWith('https://a.forgeweb.app/api/send')) {
      umamiStatuses.push(response.status())
    }
    // 200 only once the server has forwarded the report to the ingest.
    if (new URL(response.url()).pathname === '/api/errors') {
      errorReportStatus = response.status()
    }
  })

  const origin = `http://127.0.0.1:${managedPorts({ frontend: 15183 }).frontend}`
  const allowLoopbackDocument = async (route: Route) => {
    const response = await route.fetch()
    const body = (await response.text()).replace(
      'data-domains="forgeweb.app"',
      'data-domains="127.0.0.1"',
    )
    await route.fulfill({ response, body })
  }
  await page.route(`${origin}/login?traffic=smoke`, allowLoopbackDocument, { times: 1 })
  await page.route(`${origin}/play/game?traffic=smoke`, allowLoopbackDocument, { times: 1 })
  await page.route(
    `${origin}/analytics-filter.js*`,
    async (route) => {
      const response = await route.fetch()
      const body = (await response.text()).replace(
        "window.location.hostname !== 'forgeweb.app'",
        "window.location.hostname !== '127.0.0.1'",
      )
      await route.fulfill({ response, body })
    },
    { times: 2 },
  )
  await page.goto(`${origin}/login?traffic=smoke`, { waitUntil: 'domcontentloaded' })
  const email = uniqueEmail('browser-engine-telemetry')
  await page.evaluate(
    async ({ email }) => {
      await fetch('/api/auth/request-code', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      })
      const response = await fetch('/api/auth/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, code: '123456' }),
      })
      if (!response.ok) {
        throw new Error(`Authentication failed (${response.status})`)
      }
    },
    { email },
  )
  await page.goto(`${origin}/play/game?traffic=smoke`, { waitUntil: 'domcontentloaded' })
  await expect.poll(() => page.evaluate(() => Boolean(window.umami))).toBe(true)
  await page.getByRole('button', { name: 'Constructed', exact: true }).click()
  await page.getByRole('button', { name: 'Boros Burn 60 cards' }).click()
  await mirrorDeck(page)
  await page.getByRole('button', { name: 'Start game', exact: true }).click()
  await expect
    .poll(() => page.evaluate(() => window.__greState?.()?.horizon?.promptKey), {
      timeout: 240_000,
    })
    .not.toBeFalsy()
  const worker = page.workers().find((candidate) => ENGINE_WORKER.test(candidate.url()))
  expect(worker).toBeDefined()
  await worker!.evaluate(() => {
    setTimeout(() => {
      throw new Error('Browser engine telemetry qualification crash')
    }, 0)
  })
  // The first crash is retried, so it reports as `auto-retry` and the game carries on.
  await expect.poll(() => browserLifecycleStages.includes('auto-retry')).toBe(true)
  await expect.poll(() => errorReportStatus).not.toBeNull()
  const evidence = {
    umamiRequestCount: umamiStatuses.length,
    umamiStatuses,
    browserLifecycleStages,
    errorReportStatus,
  }
  const path = info.outputPath('live-telemetry.json')
  await writeFile(path, JSON.stringify(evidence, null, 2))
  await info.attach('live-telemetry', { path, contentType: 'application/json' })
  await page.close()
  expect(errorReportStatus).toBe(200)
  expect(umamiStatuses.every((status) => status >= 200 && status < 300)).toBe(true)
})
