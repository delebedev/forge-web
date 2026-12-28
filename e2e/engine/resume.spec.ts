import { expect, test, type Page } from '@playwright/test'
import { hideCardArt } from '../support/card-art'
import { horizon, pinSeed, playOne, startGame, state } from '../support/engine-match'
import { signIn } from '../support/sign-in'

function savedJournal(page: Page, incompatible = false) {
  return page.evaluate(
    (changeCheckpoint) =>
      new Promise<{
        checkpoint: { stateId: number } | null
        inputs: number[][]
      } | null>((resolve, reject) => {
        const open = indexedDB.open('forge-saved-match')
        open.onerror = () => reject(open.error)
        open.onsuccess = () => {
          const db = open.result
          const tx = db.transaction(['meta', 'inputs'], changeCheckpoint ? 'readwrite' : 'readonly')
          const meta = tx.objectStore('meta')
          let journal: Parameters<typeof resolve>[0] = null
          const read = (key: 'promoted' | 'current') => {
            const request = meta.get(key)
            request.onsuccess = () => {
              const row = request.result
              const save = key === 'promoted' ? row?.save : row
              if (!save) {
                if (key === 'promoted') {
                  read('current')
                }
                return
              }
              if (changeCheckpoint && save.checkpoint) {
                save.checkpoint.stateId++
                meta.put(key === 'promoted' ? row : save, key)
              }
              const inputs = (key === 'promoted' ? meta : tx.objectStore('inputs')).getAll(
                IDBKeyRange.bound([save.attemptId, 0], [save.attemptId, Infinity]),
              )
              inputs.onsuccess = () => {
                journal = {
                  ...save,
                  inputs: inputs.result.map((bytes: Uint8Array) => Array.from(bytes)),
                }
              }
            }
          }
          tx.oncomplete = () => {
            db.close()
            resolve(journal)
          }
          tx.onabort = () => {
            db.close()
            reject(tx.error)
          }
          read('promoted')
        }
      }),
    incompatible,
  )
}

// A real reload must keep the last good save, then rebuild the same match and accept its next move.
test('a reloaded match page resumes the match (constructed turn 2)', async ({ page }, testInfo) => {
  test.setTimeout(900_000)
  await hideCardArt(page)
  await pinSeed(page, 42)
  await signIn(page, 'browser-resume')
  await startGame(page, { format: 'Constructed', seed: 42 })
  const keep = page.getByRole('button', { name: 'Keep hand', exact: true })
  if (await keep.isVisible()) {
    await keep.click()
    await horizon(page)
  }

  let current = await state(page)
  for (let played = 0; current.turn < 2 && !current.gameOver && played < 20; played++) {
    await playOne(page)
    current = await state(page)
  }
  expect(current.turn).toBeGreaterThanOrEqual(2)
  expect(current.gameOver).toBe(false)
  await playOne(page)
  const before = await state(page)
  expect(before.matchId).toBeTruthy()
  const url = page.url()

  await expect.poll(async () => (await savedJournal(page))?.checkpoint?.stateId).toBeGreaterThan(0)
  const saved = await savedJournal(page)
  const manifest = '**/browser-engine/release.json'
  await page.route(manifest, (route) => route.abort('failed'))
  await page.reload()
  const offer = page.getByRole('dialog', { name: 'Game in progress' })
  await expect(offer).toContainText('Your save is still here.')
  expect(await savedJournal(page)).toEqual(saved)
  await page.screenshot({ path: testInfo.outputPath('saved-game-retry.png') })

  await page.unroute(manifest)
  await offer.getByRole('button', { name: 'Try again', exact: true }).click()
  await expect
    .poll(() => page.evaluate(() => window.__greState?.()?.positionKey), { timeout: 240_000 })
    .toBe(before.positionKey)
  await horizon(page)
  await expect(page).toHaveURL(url)
  const resumed = await state(page)
  expect(resumed).toMatchObject({
    matchId: before.matchId,
    actions: before.actions,
    gameOver: false,
  })
  expect(resumed.horizon).not.toBeNull()

  // A second reload before the player makes another decision still verifies a checkpoint.
  expect((await savedJournal(page))?.checkpoint).not.toBeNull()
  await page.reload({ waitUntil: 'domcontentloaded' })
  await expect
    .poll(() => page.evaluate(() => window.__greState?.()?.positionKey), { timeout: 120_000 })
    .toBe(resumed.positionKey)
  await horizon(page)
  const continued = await state(page)

  await playOne(page)
  const next = await state(page)
  expect(next.matchId).toBe(before.matchId)
  expect(next.horizon?.promptKey).not.toBe(continued.horizon?.promptKey)
  expect(next.diagnostics.errorCount).toBe(0)
  await page.screenshot({ path: testInfo.outputPath('saved-game-next-move.png') })

  // A real replay must reject a checkpoint with the wrong sequence, even with the same engine.
  await expect
    .poll(async () => (await savedJournal(page))?.checkpoint?.stateId, { timeout: 10_000 })
    .toBeGreaterThan(0)
  const incompatible = await savedJournal(page, true)
  await page.reload({ waitUntil: 'domcontentloaded' })
  await expect(offer).toContainText('This version can’t open your saved game.', {
    timeout: 120_000,
  })
  await expect(offer.getByRole('button')).toHaveText('Let it go')
  expect(await savedJournal(page)).toEqual(incompatible)
  expect((await page.evaluate(() => window.__greState?.()))?.horizon ?? null).toBeNull()
  await page.screenshot({ path: testInfo.outputPath('saved-game-incompatible.png') })

  await page.route(manifest, (route) => route.abort('failed'))
  await page.reload({ waitUntil: 'domcontentloaded' })
  await expect(offer).toContainText('Couldn’t check your saved game.')
  await page.screenshot({ path: testInfo.outputPath('saved-game-check-unavailable.png') })
  await page.unroute(manifest)
  await offer.getByRole('button', { name: 'Try again', exact: true }).click()
  await expect(offer).toContainText('This version can’t open your saved game.')
  await offer.getByRole('button', { name: 'Let it go' }).click()
  await expect.poll(() => savedJournal(page)).toBeNull()

  await page.addInitScript(() => {
    const open = IDBFactory.prototype.open
    IDBFactory.prototype.open = function (name, version) {
      if (name === 'forge-saved-match') {
        throw new DOMException('Storage is temporarily unavailable', 'UnknownError')
      }
      return open.call(this, name, version)
    }
  })
  await page.reload({ waitUntil: 'domcontentloaded' })
  await expect(
    page.getByRole('status').filter({ hasText: 'Couldn’t read your saved game.' }),
  ).toBeVisible()
  await page.screenshot({ path: testInfo.outputPath('saved-game-read-error.png') })
})
