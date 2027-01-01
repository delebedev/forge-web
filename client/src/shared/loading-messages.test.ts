import { expect, test } from 'bun:test'
import { createLoadingMessages } from './loading-messages'

const START = { when: 'start' } as const
const regular = { id: 'general', text: 'A general message' }

test('selection is synchronous while a public, context-free request is pending', async () => {
  const waiting = Promise.withResolvers<Response>()
  const requests: [string, RequestInit][] = []
  const feed = createLoadingMessages(
    (url, options) => {
      requests.push([url, options])
      return waiting.promise
    },
    Date.now,
    () => 0.5,
  )

  const loading = feed.load()
  expect(feed.load()).toBe(loading)
  expect(feed.choose(START)).toBeNull()
  expect(requests).toEqual([
    [
      '/api/loading-messages',
      {
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        priority: 'low',
        signal: expect.any(AbortSignal),
      },
    ],
  ])

  waiting.resolve(Response.json([regular]))
  await loading
  expect(feed.choose(START)).toEqual({ ...regular, priority: 'regular' })
})

test('chooses for start, resume and friends by context, format and priority without repeating IDs', async () => {
  const feed = createLoadingMessages(
    async () =>
      Response.json([
        regular,
        { id: 'resume-only', text: 'Resume', when: ['resume'], priority: 'featured' },
        { id: 'commander-only', text: 'Commander', when: ['friends'], format: 'commander' },
        { id: 'friends-only', text: 'Table', when: ['friends'] },
        {
          id: 'start-notice',
          text: 'News',
          when: ['start'],
          priority: 'notice',
          until: '2027-01-02T00:00:00Z',
        },
      ]),
    () => Date.parse('2027-01-01T00:00:00Z'),
    () => 0.5,
  )
  await feed.load()

  expect(feed.choose(START)?.id).toBe('start-notice')
  expect(feed.choose(START)?.id).toBe(regular.id)
  expect(feed.choose(START)).toBeNull()
  expect(feed.choose({ when: 'resume' })?.id).toBe('resume-only')
  expect(feed.choose({ when: 'friends', format: 'constructed' })?.id).toBe('friends-only')
  expect(feed.choose({ when: 'friends', format: 'commander' })?.id).toBe('commander-only')
  expect(feed.choose({ when: 'friends', format: 'commander' })).toBeNull()
})

test('silence consumes nothing and cached messages expire at the UTC boundary', async () => {
  const until = '2027-01-01T00:00:05Z'
  let time = Date.parse('2027-01-01T00:00:00Z')
  let chance = 0.1
  const friends = { when: 'friends' } as const
  const feed = createLoadingMessages(
    async () =>
      Response.json([
        { id: 'notice', text: 'Time-sensitive', when: ['start'], priority: 'notice', until },
        { ...regular, when: ['friends'] },
      ]),
    () => time,
    () => chance,
  )
  await feed.load()
  expect(feed.choose(friends)).toBeNull()
  chance = 0.5
  expect(feed.choose(friends)?.id).toBe(regular.id)
  time = Date.parse(until)
  expect(feed.choose(START)).toBeNull()
})

test('local device, OS, browser and mode filters must all match', async () => {
  const audience = { device: 'phone', os: 'ios', browser: 'safari', mode: 'pwa' }
  const feed = createLoadingMessages(
    async () => Response.json([{ ...regular, ...audience }]),
    Date.now,
    () => 0.5,
  )
  await feed.load()
  expect(feed.choose(START)).toBeNull()
  expect(feed.choose({ ...START, ...audience, device: 'tablet' })).toBeNull()
  expect(feed.choose({ ...START, ...audience, os: 'unknown' })).toBeNull()
  expect(feed.choose({ ...START, ...audience, browser: 'chrome' })).toBeNull()
  expect(feed.choose({ ...START, ...audience, mode: 'browser' })).toBeNull()
  expect(feed.choose({ ...START, ...audience })?.id).toBe(regular.id)
})

test('a missing, invalid or unreachable feed is silent and can recover on refresh', async () => {
  const responses = [
    () => new Response(null, { status: 404 }),
    () => Response.json([{ ...regular, priority: 'unrecognized' }]),
    () => {
      throw new Error('Network unavailable')
    },
    () => Response.json([regular]),
  ]
  let time = 0
  const feed = createLoadingMessages(
    async () => responses.shift()!(),
    () => time,
    () => 0.5,
  )
  for (let attempt = 0; attempt < 3; attempt++) {
    await feed.load()
    expect(feed.choose(START)).toBeNull()
    time += 60_000
  }
  await feed.load()
  expect(feed.choose(START)?.id).toBe(regular.id)
})
