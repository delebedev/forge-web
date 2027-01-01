import { expect, mock, spyOn, test } from 'bun:test'
import * as Sentry from '@sentry/react'
import { initReporting, tableError } from './reporting'
import * as paths from './private-path'

test('only linked positions suppress reporting across navigation', async () => {
  const original = { ...paths }
  const init = spyOn(Sentry, 'init').mockImplementation(() => undefined)
  const location = Object.getOwnPropertyDescriptor(globalThis, 'location')
  const next = new URL('https://forgeweb.app/decks')
  Object.defineProperty(globalThis, 'location', { configurable: true, writable: true, value: next })
  try {
    for (const path of ['/play/position', '/play/table', '/play/game']) {
      await mock.module('./private-path', () => ({
        ...original,
        positionDocument: paths.isPositionPath(path),
        tableDocument: path === '/play/table',
      }))
      initReporting('https://example@errors.example.test/1')
      expect(init).toHaveBeenCalledTimes(
        path === '/play/position' ? 0 : path === '/play/table' ? 1 : 2,
      )
      if (path === '/play/table') {
        const tableBeforeSend = init.mock.calls[0]?.[0]?.beforeSend
        expect(tableBeforeSend).toBeDefined()
        const event = {
          type: undefined,
          breadcrumbs: [{ message: 'private invite' }],
          exception: { values: [{ value: 'private player name' }] },
        }
        const submitted = await tableBeforeSend!(event, {})
        expect(submitted?.exception?.values?.[0]?.value).toBe('Error in a friends table document')
        expect(JSON.stringify(submitted)).not.toContain('private')
        next.pathname = '/play/position'
        expect(await tableBeforeSend!(event, {})).toBeNull()
        next.pathname = '/decks'
      }
    }
  } finally {
    init.mockRestore()
    await mock.module('./private-path', () => original)
    if (location) {
      Object.defineProperty(globalThis, 'location', location)
    } else {
      Reflect.deleteProperty(globalThis, 'location')
    }
  }
})

test('table errors keep source locations without names, invite or seat data', () => {
  const file = 'https://forgeweb.app/assets/board.js'
  const debugId = '749c6c02-4613-47a4-bd4c-bfe0c9569741'
  const report = tableError(
    {
      type: undefined,
      breadcrumbs: [{ message: 'private' }],
      contexts: { game: { seat: 'private' } },
      request: { url: '/play/table#private' },
      debug_meta: {
        images: [
          { type: 'sourcemap', code_file: file + '?private', debug_id: debugId },
          { type: 'sourcemap', code_file: '/play/table#private', debug_id: debugId },
          { type: 'sourcemap', code_file: file, debug_id: 'private' },
        ],
      },
      exception: {
        values: [
          {
            value: 'private',
            stacktrace: {
              frames: [
                { filename: file + '?private', lineno: 17 },
                { filename: '/play/table#private' },
              ],
            },
          },
        ],
      },
    },
    'https://forgeweb.app',
  )
  expect(report.exception?.values?.[0]?.stacktrace?.frames).toEqual([
    { filename: file, lineno: 17 },
  ])
  expect(report.debug_meta?.images).toEqual([
    { type: 'sourcemap', code_file: file, debug_id: debugId },
  ])
  expect(JSON.stringify(report)).not.toContain('private')
})

test('table API errors keep fixed diagnostics and discard values outside the contract', () => {
  const origin = 'https://forgeweb.app'
  const response = tableError(
    {
      type: undefined,
      message: 'private',
      tags: {
        failure_category: 'api-http',
        api_operation: 'GET /api/decks',
        api_route: '/api/decks/{deckId}',
        http_status: 500,
        backend_release: 'abcdef1',
        match_id: 'private',
      },
    },
    origin,
  )
  expect(response.tags).toMatchObject({
    failure_category: 'api-http',
    api_operation: 'GET /api/decks',
    api_route: '/api/decks/{deckId}',
    http_status: 500,
    backend_release: 'abcdef1',
  })
  expect(JSON.stringify(response)).not.toContain('private')
})
