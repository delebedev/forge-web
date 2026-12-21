import { expect, test } from 'bun:test'
import { browserEnvironment } from './browser-environment'

test('browser and OS are family plus a short version, never the user agent', () => {
  const cases: [string, ReturnType<typeof browserEnvironment>][] = [
    [
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.3.1 Safari/605.1.15 private',
      { browser_family: 'Safari', browser_version: '18', os_family: 'macOS', os_version: '10.15' },
    ],
    [
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1',
      { browser_family: 'Chrome', browser_version: '131', os_family: 'iOS', os_version: '17.4' },
    ],
    [
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36 Edg/130.0.2849.68',
      { browser_family: 'Edge', browser_version: '130', os_family: 'Windows', os_version: '10.0' },
    ],
    [
      'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
      { browser_family: 'Chrome', browser_version: '131', os_family: 'Android', os_version: '14' },
    ],
    [
      'Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0',
      {
        browser_family: 'Firefox',
        browser_version: '133',
        os_family: 'Linux',
        os_version: 'unknown',
      },
    ],
    [
      'Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      {
        browser_family: 'Chrome',
        browser_version: '131',
        os_family: 'ChromeOS',
        os_version: '14541.0',
      },
    ],
    [
      '',
      {
        browser_family: 'unknown',
        browser_version: 'unknown',
        os_family: 'unknown',
        os_version: 'unknown',
      },
    ],
  ]
  for (const [userAgent, environment] of cases) {
    expect(browserEnvironment(userAgent)).toEqual(environment)
  }
  expect(browserEnvironment(`Chrome/${'9'.repeat(200)}`).browser_version).toHaveLength(8)
})

test('defaults to the page user agent', () => {
  expect(browserEnvironment()).toEqual(browserEnvironment(globalThis.navigator?.userAgent ?? ''))
})
