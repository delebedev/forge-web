import { expect, mock, spyOn, test } from 'bun:test'
import * as Sentry from '@sentry/react'
import { initReporting } from './reporting'
import { shouldLoadSessionReplay } from './session-replay'
import { isPrivateTablePath } from './private-path'

test('the same Decks visit allows replay and error reporting only in a public document', async () => {
  const init = spyOn(Sentry, 'init').mockImplementation(() => undefined)
  const decks = {
    hostname: 'forgeweb.app',
    pathname: '/decks',
    production: true,
    smoke: false,
    firstDeviceSession: true,
    sampled: true,
  }
  try {
    for (const openingPath of ['/play/table', '/play/game']) {
      await mock.module('./private-path', () => ({
        isPrivateTablePath,
        privateDocument: isPrivateTablePath(openingPath),
      }))
      initReporting('https://example@errors.example.test/1')
      const allow = openingPath === '/play/game'
      expect(init).toHaveBeenCalledTimes(allow ? 1 : 0)
      expect(shouldLoadSessionReplay(decks)).toBe(allow)
    }
  } finally {
    init.mockRestore()
    await mock.module('./private-path', () => ({ isPrivateTablePath, privateDocument: false }))
  }
})
