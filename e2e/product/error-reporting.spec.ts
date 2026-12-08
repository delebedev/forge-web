import { expect, test } from '@playwright/test'
import { createServer, type Server } from 'node:http'

// The suite builds the frontend with this reporting address and has the server forward to it.
const dsn = new URL(process.env['FORGE_WEB_E2E_REPORTING_DSN'] ?? 'http://unset@127.0.0.1:1/1')
const received: { path: string; body: string }[] = []
let ingest: Server

test.beforeAll(async () => {
  ingest = createServer((req, res) => {
    let body = ''
    req.on('data', (chunk: Buffer) => (body += chunk.toString()))
    req.on('end', () => {
      received.push({ path: req.url ?? '', body })
      res.writeHead(200).end('{}')
    })
  })
  await new Promise<void>((resolve) => ingest.listen(Number(dsn.port), '127.0.0.1', resolve))
})

test.afterAll(() => new Promise<void>((resolve) => ingest.close(() => resolve())))

test('an uncaught browser error reaches the error ingest through our own origin', async ({
  page,
}) => {
  test.skip(!process.env['FORGE_WEB_E2E_REPORTING_DSN'], 'Runs in the product suite')
  const thirdParty: string[] = []
  page.on('request', (request) => {
    if (new URL(request.url()).port === dsn.port) {
      thirdParty.push(request.url())
    }
  })
  await page.goto('/login')
  const tunnelled = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === '/api/errors' &&
      Boolean(response.request().postData()?.includes('error reporting tunnel probe')),
  )
  await page.evaluate(() => {
    setTimeout(() => {
      throw new Error('error reporting tunnel probe')
    }, 0)
  })

  expect((await tunnelled).status()).toBe(200)
  await expect
    .poll(() => received.find(({ body }) => body.includes('error reporting tunnel probe')))
    .toMatchObject({ path: `/api/1/envelope/?sentry_version=7&sentry_key=${dsn.username}` })
  // The page itself never contacted the ingest.
  expect(thirdParty).toEqual([])
})
