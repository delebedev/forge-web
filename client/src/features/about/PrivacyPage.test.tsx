import { expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { PrivacyPage } from './PrivacyPage'

test('Privacy says what is kept, what is not, who else sees it and how to have it deleted', () => {
  const html = renderToStaticMarkup(<PrivacyPage />).replace(/\s+/g, ' ')
  expect(html).toContain('We keep the games you play, against the computer or with friends')
  expect(html).toContain('may keep them for good')
  expect(html).toContain(
    'We don’t keep who played them, unless you report a bug or something goes wrong',
  )
  expect(html).toContain('we keep your email, decks, draft and sealed runs')
  expect(html).toContain('A random ID in your browser, and your account if you sign in')
  expect(html).toContain('we may leave you a letter in the game')
  expect(html).toContain('Outside games, we save how our pages looked')
  expect(html).toContain('We delete it within about a week, unless we keep one visit')
  expect(html).toContain('Other companies run our sign-in emails, error and game health reports')
  expect(html).toContain('any game that a bug report or an automatic report names')
  expect(html).toContain('We keep no link to your other games')
  // Players read "recording" as a video of their screen.
  expect(html).not.toMatch(/record/i)
  expect(html).toContain('href="mailto:hello@forgeweb.app"')
})
