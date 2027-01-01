import { expect, mock, spyOn, test } from 'bun:test'
import * as Sentry from '@sentry/react'
import { initReporting, tableError } from './reporting'
import * as paths from './private-path'

test('only linked positions suppress reporting across navigation', async () => {
  const original = { ...paths }
  const init = spyOn(Sentry, 'init').mockImplementation(() => undefined)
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
    }
  } finally {
    init.mockRestore()
    await mock.module('./private-path', () => original)
  }
})

test('table errors keep source locations without names, invite or seat data', () => {
  const file = 'https://forgeweb.app/assets/board.js'
  const report = tableError(
    {
      type: undefined,
      breadcrumbs: [{ message: 'private' }],
      contexts: { game: { seat: 'private' } },
      request: { url: '/play/table#private' },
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
  expect(JSON.stringify(report)).not.toContain('private')
})
