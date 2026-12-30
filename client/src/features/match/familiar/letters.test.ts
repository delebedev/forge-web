import { afterEach, beforeEach, expect, spyOn, test } from 'bun:test'
import { authStore } from '@shared/auth/auth'
import { deviceId } from '@shared/device-id'
import { hasVisited, markRead, oldestLetter, rememberVisit } from './letters'

const letter = { id: 'a', title: 'Good news', body: 'It is fixed.', flavor: 'Crumbs.' }
const signal = new AbortController().signal
let fetching: ReturnType<typeof spyOn<typeof globalThis, 'fetch'>>

beforeEach(() => {
  fetching = spyOn(globalThis, 'fetch')
})
afterEach(() => {
  fetching.mockRestore()
})
const answer = (reply: () => Promise<Response>) =>
  fetching.mockImplementation(Object.assign(reply, { preconnect: () => {} }))

test('the first letter in the list is the one he brings', async () => {
  answer(async () => Response.json([letter, { ...letter, id: 'b' }]))
  expect(await oldestLetter(signal)).toEqual(letter)
})

test('a failed letters request brings nothing and leaves the player signed in', async () => {
  authStore.setAuthenticated({ id: 'p1', name: 'Player' })
  const failures: (() => Promise<Response>)[] = [
    async () => new Response(null, { status: 401 }),
    async () => new Response('Internal error', { status: 500 }),
    async () => new Response('<!doctype html>'),
    async () => Response.json([{ id: 'a' }]),
    async () => Response.json([]),
    () => Promise.reject(new TypeError('Failed to fetch')),
  ]
  for (const failure of failures) {
    answer(failure)
    expect(await oldestLetter(signal)).toBeNull()
  }
  expect(authStore.isAuthenticated).toBe(true)
  authStore.clear()
})

test('marking a letter read is tried again after a failure, not after an answer', async () => {
  let calls = 0
  answer(async () => new Response(null, { status: ++calls === 1 ? 503 : 204 }))
  await markRead('a b', [0, 0])
  expect(calls).toBe(2)
  expect(fetching.mock.calls[0]?.[1]?.headers).toEqual({ 'X-Device-Id': deviceId() })
  expect(String(fetching.mock.calls[0]?.[0])).toEndWith('/api/letters/a%20b/read')

  calls = 0
  answer(async () => {
    calls++
    throw new TypeError('Failed to fetch')
  })
  await markRead('a', [0, 0])
  expect(calls).toBe(3)
})

test('a match he has been to is remembered, others are not', () => {
  rememberVisit('match-1')
  expect(hasVisited('match-1')).toBe(true)
  expect(hasVisited('match-2')).toBe(false)
})
