import { expect, test } from 'bun:test'
import { loginReturnPath, signInBackPath, signInHeading } from './login-return'

test('login returns only to an allowlisted path', () => {
  expect(loginReturnPath('/roadmap')).toBe('/play/game')
  expect(loginReturnPath('/roadmap', '/decks')).toBe('/play/game')
  for (const path of [null, 'https://example.test', '//example.test', '/play/game?seed=1']) {
    expect(loginReturnPath(path)).toBe('/play/game')
    expect(loginReturnPath(null, path ?? '')).toBe('/play/game')
  }
  expect(loginReturnPath('https://example.test', '/decks')).toBe('/play/game')
})

test('sign-in returns to the account route the player was headed to', () => {
  expect(loginReturnPath(null, '/decks?')).toBe('/decks')
  expect(loginReturnPath('/decks/')).toBe('/decks/')
  expect(loginReturnPath(null, '/decks/deck-1?')).toBe('/decks/deck-1')
  const readyMade = `/decks/${encodeURIComponent("precon:Y'shtola - Spell Control")}`
  expect(loginReturnPath(readyMade)).toBe(readyMade)
  expect(loginReturnPath(null, '/play/limited?mode=sealed')).toBe('/play/limited?mode=sealed')
  expect(loginReturnPath(null, '/play/limited?mode=other')).toBe('/play/limited')
  expect(loginReturnPath('/play/game?format=constructed')).toBe('/play/game?format=constructed')
  expect(loginReturnPath('/play/game?format=other')).toBe('/play/game')
  expect(loginReturnPath('/decks/a/b')).toBe('/play/game')
  expect(loginReturnPath(null, '/login?')).toBe('/play/game')
})

test('the sign-in heading names what the account is for', () => {
  expect(signInHeading('/decks')).toBe('Sign in to save decks.')
  expect(signInHeading('/play/limited?mode=draft')).toBe('Sign in to play draft and sealed.')
  expect(signInHeading('/roadmap')).toBe('Sign in to your account.')
  expect(signInHeading('/play/game')).toBe('Sign in to your account.')
})

test('Back leaves sign-in for the public page that asked for it', () => {
  expect(signInBackPath('/roadmap')).toBe('/')
  expect(signInBackPath('/decks')).toBe('/decks')
  // A saved deck's own page would only ask for sign-in again.
  expect(signInBackPath('/decks/deck-1')).toBe('/decks')
  expect(signInBackPath('/play/limited?mode=draft')).toBe('/')
})

test('an unparseable return path falls back to play', () => {
  expect(loginReturnPath('/\\')).toBe('/play/game')
  expect(loginReturnPath(null, '/\\')).toBe('/play/game')
})
