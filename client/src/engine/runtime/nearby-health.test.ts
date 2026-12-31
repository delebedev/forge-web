import { expect, test } from 'bun:test'
import { NearbyReports } from './nearby-health'

const report = {
  event: 'nearby.pair',
  purpose: 'join',
  role: 'guest',
  scanned: true,
  result: 'connected',
  browser: 'Safari',
  browser_version: '18',
  os: 'iOS',
  page_release: 'abcdef1',
  device: 'tablet',
  offline: true,
  offline_shell: true,
  elapsed_ms: 10,
}

function browser() {
  let saved: string | null = null
  const requests: RequestInit[] = []
  const page = {
    navigator: { onLine: false },
    reachable: true,
    localStorage: {
      getItem: () => saved,
      setItem: (_key: string, value: string) => {
        saved = value
      },
      removeItem: () => {
        saved = null
      },
    },
    async fetch(url: string, options: RequestInit) {
      expect(url).toBe('/api/game-health')
      requests.push(options)
      if (!page.reachable) {
        throw new TypeError('offline')
      }
      return new Response(null, { status: 204 })
    },
  }
  return { page, requests, read: () => JSON.parse(saved ?? '[]') }
}

test('only the latest 16 anonymous outcomes survive a cold start and flush once across tabs', async () => {
  const { page, requests, read } = browser()
  const reports = new NearbyReports(page)
  for (let elapsed_ms = 0; elapsed_ms < 18; elapsed_ms++) {
    await reports.send({ ...report, elapsed_ms })
  }
  await reports.send({ ...report, invite: 'reject' })
  await reports.flush()
  expect(requests).toBeEmpty()
  expect(read()).toHaveLength(16)
  page.navigator.onLine = true
  await Promise.all([new NearbyReports(page).flush(), reports.flush()])
  expect(requests).toHaveLength(16)
  expect(requests[0]).toMatchObject({
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    redirect: 'error',
    method: 'POST',
  })
  expect(JSON.parse(String(requests[0]?.body))).toEqual({ ...report, elapsed_ms: 2 })
  expect(read()).toEqual([])
})

test('a Wi-Fi network without internet defers delivery and does not spin', async () => {
  const { page, requests, read } = browser()
  page.navigator.onLine = true
  page.reachable = false
  const reports = new NearbyReports(page)
  await reports.send({ ...report, offline: false })
  expect(requests).toHaveLength(1)
  expect(read()).toHaveLength(1)
  page.reachable = true
  await reports.flush()
  expect(requests).toHaveLength(2)
  expect(requests[1]?.body).toEqual(requests[0]?.body)
  expect(read()).toBeEmpty()
})

test('expired, malformed and other health records never leave the queue', async () => {
  const { page, requests, read } = browser()
  page.navigator.onLine = true
  const at = Date.now()
  page.localStorage.setItem(
    '',
    JSON.stringify([
      { at: at - 86_400_001, message: report },
      { at, message: { ...report, sdp: 'reject' } },
      { at, message: { ...report, device_id: 'reject' } },
      { at, message: { event: 'game.ready' } },
      null,
    ]),
  )
  await new NearbyReports(page).flush()
  expect(requests).toBeEmpty()
  expect(read()).toBeEmpty()
})
