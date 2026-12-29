import { expect, mock, spyOn, test } from 'bun:test'
import * as Sentry from '@sentry/react'
import { initReporting } from './reporting'
import { isPrivateTablePath } from './private-path'

test('the same Decks visit reports errors only in a public document', async () => {
  const init = spyOn(Sentry, 'init').mockImplementation(() => undefined)
  try {
    for (const openingPath of ['/play/table', '/play/game']) {
      await mock.module('./private-path', () => ({
        isPrivateTablePath,
        privateDocument: isPrivateTablePath(openingPath),
      }))
      initReporting('https://example@errors.example.test/1')
      expect(init).toHaveBeenCalledTimes(openingPath === '/play/game' ? 1 : 0)
    }
  } finally {
    init.mockRestore()
    await mock.module('./private-path', () => ({ isPrivateTablePath, privateDocument: false }))
  }
})
