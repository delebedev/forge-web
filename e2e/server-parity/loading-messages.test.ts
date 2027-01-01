import { expect, test } from 'bun:test'
import defaults from '../../server/default-loading-messages.json'
import { LoadingMessagesSchema, type LoadingMessage } from '../../server/contract/wire-schemas'
import { PARITY_OPERATOR_TOKEN } from './server'
import { expectEmpty, readJson, useServer } from './support'

const { api, server } = useServer()
const publicRoute = '/api/loading-messages'
const operatorRoute = '/api/operator/loading-messages'
const operator = { Authorization: `Bearer ${PARITY_OPERATOR_TOKEN}` }
const regular = {
  id: 'back-to-play',
  text: 'Back to play',
  when: ['resume'],
} satisfies LoadingMessage
const featured = {
  id: 'friends',
  text: 'Four players fit at a Commander table.',
  when: ['friends'],
  format: 'commander',
  priority: 'featured',
  device: 'phone',
  os: 'ios',
  browser: 'safari',
  mode: 'pwa',
} satisfies LoadingMessage

function publish(json: unknown, headers: HeadersInit = operator) {
  return api(operatorRoute, { method: 'PUT', headers, json })
}

async function readFeed() {
  const response = await api(publicRoute)
  expect(response.headers.get('Set-Cookie')).toBeNull()
  expect(response.headers.get('Cache-Control')).toBe('public, max-age=60')
  return readJson(response, 'GET /api/loading-messages', '200')
}

test('the first publication replaces the starter messages and clearing survives a restart', async () => {
  const starterMessages = LoadingMessagesSchema.parse(defaults)
  expect(await readFeed()).toEqual(starterMessages)
  const hidden = await publish([regular], {})
  expect(hidden.headers.get('Cache-Control')).toBe('no-store')
  await expectEmpty(hidden, 404)
  expect(await readFeed()).toEqual(starterMessages)

  const updated = await publish([regular, featured])
  expect(updated.headers.get('Cache-Control')).toBe('no-store')
  await expectEmpty(updated, 204)
  expect(await readFeed()).toEqual([regular, featured])

  await server().restart()
  expect(await readFeed()).toEqual([regular, featured])
  await expectEmpty(await publish([]), 204)
  await server().restart()
  expect(await readFeed()).toEqual([])
})

test('a malformed or invalid replacement leaves the published list intact', async () => {
  await expectEmpty(await publish([regular]), 204)
  const malformed = await api(operatorRoute, {
    method: 'PUT',
    body: '[',
    headers: { ...operator, 'Content-Type': 'application/json' },
  })
  expect(malformed.status).toBe(400)
  for (const invalid of [
    { messages: [featured] },
    [featured, { ...featured, text: 'Another message' }],
    [featured, { id: '', text: 'Missing id' }],
    [featured, { id: 'empty', text: ' ' }],
    [featured, { id: 'multiline', text: 'One\nTwo' }],
    [featured, { id: 'long', text: 'a'.repeat(101) }],
    [{ ...featured, when: ['match'] }],
    [{ ...featured, format: 'commdander' }],
    [{ ...featured, format: 'brawl' }],
    [{ ...featured, format: 'oathbreaker' }],
    [{ ...featured, device: 'mobile' }],
    [{ ...featured, os: 'iOS' }],
    [{ ...featured, browser: 'unknown' }],
    [{ ...featured, mode: 'installed' }],
    [{ ...featured, priority: 'notice' }],
    [{ ...featured, priority: 'notice', until: '2027-07-18T20:00:00+01:00' }],
    [{ ...featured, priority: 'notice', until: '2027-02-30T20:00:00Z' }],
  ]) {
    const rejected = await publish(invalid)
    expect(rejected.status).toBe(400)
    expect(rejected.headers.get('Cache-Control')).toBe('no-store')
  }
  expect(await readFeed()).toEqual([regular])
})

test('public reads omit expired messages and use the next expiration when caching', async () => {
  const expired = {
    id: 'expired',
    text: 'Old news',
    priority: 'notice',
    until: '2000-01-01T00:00:00Z',
  }
  const imminent = {
    id: 'imminent',
    text: 'New news',
    priority: 'notice',
    until: new Date(Date.now() + 30_000).toISOString(),
  } satisfies LoadingMessage
  await expectEmpty(await publish([regular, expired, imminent]), 204)
  const response = await api(publicRoute)
  const maxAge = /^public, max-age=(\d+)$/.exec(response.headers.get('Cache-Control') ?? '')
  expect(Number(maxAge?.[1])).toBeLessThanOrEqual(30)
  expect(await readJson(response, 'GET /api/loading-messages', '200')).toEqual([regular, imminent])
})
