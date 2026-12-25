import { expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { PrivacyPage } from './PrivacyPage'

test('Privacy says games are recorded and how to have them deleted', () => {
  const html = renderToStaticMarkup(<PrivacyPage />)
  expect(html).toContain('We record and keep the games')
  expect(html).toContain('We may keep them for good')
  expect(html).toContain('such as deck names and cards')
  expect(html).toContain('We don’t record games with friends')
  expect(html).toContain('href="mailto:hello@forgeweb.app"')
})
