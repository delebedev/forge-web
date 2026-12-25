import { expect, test } from 'bun:test'
import { loadPage } from './load-page'

function tab(older: boolean) {
  let reloads = 0
  const release = {
    reloadBeforeStart: () => Promise.resolve(older),
    reload: () => {
      reloads += 1
      return true
    },
  }
  return { release, reloads: () => reloads }
}
const missing = () => Promise.reject(new Error('page file is gone'))

test('a tab from before a release reloads when a page is gone, and shows no failure meanwhile', async () => {
  const { release, reloads } = tab(true)
  let settled = false
  const settle = () => {
    settled = true
  }
  void loadPage(missing, release).then(settle, settle)
  await Bun.sleep(5)
  expect(reloads()).toBe(1)
  expect(settled).toBe(false)
})

test('a tab on the live release reports the failure', async () => {
  const { release, reloads } = tab(false)
  const failure = await loadPage(missing, release).catch((error: Error) => error.message)
  expect(failure).toBe('page file is gone')
  expect(reloads()).toBe(0)
})
