import { expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { PrivacyPage } from './PrivacyPage'

test('Privacy says what is kept, what is not and how to have it deleted', () => {
  const html = renderToStaticMarkup(<PrivacyPage />)
  expect(html).toContain('the games you play against the computer or with friends')
  expect(html).toContain('We may keep games for good')
  expect(html).toContain('We don’t keep who played them')
  expect(html).toMatch(/any game that a bug report or an automatic report\s+names/)
  expect(html).toContain('We keep no link to your other games')
  expect(html).toContain('A game with friends is kept without the names typed at the table')
  expect(html).toContain('The table’s lobby and the draft itself are also covered by')
  expect(html).toContain('The company that runs our error reports also gets counts of how games')
  expect(html).toMatch(/Only\s+the report of a broken game says who was playing/)
  expect(html).toMatch(/your browser’s random ID, and your account if you’re signed\s+in/)
  expect(html).toContain('We may leave you a short letter in the game')
  expect(html).toContain('This stops during games')
  expect(html).toMatch(/We\s+delete it within about a week, unless we keep one visit/)
  // Players read "recording" as a video of their screen.
  expect(html).not.toMatch(/record/i)
  expect(html).toContain('href="mailto:hello@forgeweb.app"')
})
