import { afterEach, beforeEach, expect, spyOn, test, type Mock } from 'bun:test'
import * as Sentry from '@sentry/react'
import { loadPage } from './load-page'

function tab(older: boolean, reloading = false) {
  let reloads = 0
  const release = {
    reloading,
    reloadBeforeStart: () => Promise.resolve(older),
    reload: () => {
      reloads += 1
      return true
    },
  }
  return { release, reloads: () => reloads }
}
let reported: Mock<typeof Sentry.captureException>
beforeEach(() => {
  reported = spyOn(Sentry, 'captureException').mockReturnValue('event')
})
afterEach(() => reported.mockRestore())

const missing = () => Promise.reject(new Error('page file is gone'))

test('a tab from before a release reloads when a page is gone, and neither shows nor reports a failure', async () => {
  const { release, reloads } = tab(true)
  let settled = false
  const settle = () => {
    settled = true
  }
  void loadPage(missing, release).then(settle, settle)
  await Bun.sleep(5)
  expect(reloads()).toBe(1)
  expect(settled).toBe(false)
  expect(reported).not.toHaveBeenCalled()
})

test('a missing route chunk joins the match page’s in-flight reload', async () => {
  const { release, reloads } = tab(true, true)
  void loadPage(missing, release)
  await Bun.sleep(5)
  expect(reloads()).toBe(0)
  expect(reported).not.toHaveBeenCalled()
})

test('a tab on the live release reports the failure once and passes it on', async () => {
  const { release, reloads } = tab(false)
  const failure = await loadPage(missing, release).catch((error: Error) => error.message)
  expect(failure).toBe('page file is gone')
  expect(reloads()).toBe(0)
  expect(reported.mock.calls.map(([error]) => String(error))).toEqual(['Error: page file is gone'])
})
