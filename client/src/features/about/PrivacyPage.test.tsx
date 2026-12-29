import { expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { PrivacyPage } from './PrivacyPage'

test('Privacy says what is kept, what is not and how to have it deleted', () => {
  const html = renderToStaticMarkup(<PrivacyPage />)
  expect(html).toContain('We keep the games you play against the computer')
  expect(html).toContain('We may keep them for good')
  expect(html).toContain('We don’t keep games with friends')
  expect(html).toContain('The table’s lobby and the draft itself are also covered by')
  expect(html).toContain('This stops during games')
  expect(html).toMatch(/We\s+delete it within about a week, unless we keep one visit/)
  // Players read "recording" as a video of their screen.
  expect(html).not.toMatch(/record/i)
  expect(html).toContain('href="mailto:hello@forgeweb.app"')
})
