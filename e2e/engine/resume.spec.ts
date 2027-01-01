import { expect, test, type Page, type Route, type Worker } from '@playwright/test'
import { hideCardArt } from '../support/card-art'
import { engineBuild, serveReplacedEngine } from '../support/engine-release'
import { horizon, pinSeed, playOne, startGame, state } from '../support/engine-match'
import { ENGINE_WORKER } from '../support/engine-worker'
import { signIn } from '../support/sign-in'

/** Use the real catalog while a real gameplay send is outstanding, then let the usual restore run. */
async function lookupDuringPlay(worker: Worker, grpId: number) {
  await worker.evaluate((grpId) => {
    const lookup = { type: 'metadata', id: -1, ids: [grpId] }
    const proof = { overlapping: false, playAnswered: false, name: null as string | null }
    Object.assign(self, { catalogProof: proof })
    const post = self.postMessage.bind(self)
    let send: number | undefined
    const trace = (...args: Parameters<typeof self.postMessage>) => {
      const [{ event, data }] = args
      post(...args)
      if (event === 'command-start' && data.type === 'send' && send === undefined) {
        send = data.id
        queueMicrotask(() => {
          self.dispatchEvent(new MessageEvent('message', { data: lookup }))
        })
      } else if (event === 'metadata-start' && data.id === lookup.id) {
        proof.overlapping = send !== undefined && !proof.playAnswered
      } else if (event === 'reply') {
        if (data.id === send) {
          proof.playAnswered = true
        } else if (data.id === lookup.id) {
          proof.name = data.result?.[grpId]?.name ?? ''
        }
        if (proof.playAnswered && proof.name !== null) {
          Object.assign(self, { postMessage: post })
        }
      }
    }
    Object.assign(self, { postMessage: trace })
  }, grpId)
}

/** `anotherPage` leaves the board as a page of another release would have projected it. */
function savedJournal(page: Page, change?: 'incompatible' | 'anotherPage') {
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
                if (changeCheckpoint === 'incompatible') {
                  save.checkpoint.stateId++
                } else {
                  save.checkpoint.fingerprint = '{"board":{"fieldOfAnotherPage":1}}'
                }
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
    change,
  )
}

// A real reload must keep the last good save, then rebuild the same match and accept its next move.
test('a reloaded match page resumes the match (constructed turn 2)', async ({ page }, testInfo) => {
  test.setTimeout(900_000)
  await hideCardArt(page)
  await pinSeed(page, 42)
  await signIn(page, 'browser-resume')
  const engines = await serveReplacedEngine(page)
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
  const worker = page.workers().find((candidate) => ENGINE_WORKER.test(candidate.url()))!
  const handIds = [...new Set(current.hand.flatMap(({ grpId }) => (grpId ? [grpId] : [])))].slice(
    0,
    2,
  )
  expect(handIds).toHaveLength(2)
  for (const grpId of handIds) {
    await lookupDuringPlay(worker, grpId)
    await playOne(page)
    await expect
      .poll(() =>
        worker.evaluate(() => (self as unknown as { catalogProof: unknown }).catalogProof),
      )
      .toEqual({ overlapping: true, playAnswered: true, name: expect.stringMatching(/\S/) })
  }
  const before = await state(page)
  expect(before.horizon?.promptKey).not.toBe(current.horizon?.promptKey)
  expect(before.matchId).toBeTruthy()
  const url = page.url()

  await expect.poll(async () => (await savedJournal(page))?.checkpoint?.stateId).toBeGreaterThan(0)
  const saved = await savedJournal(page, 'anotherPage')
  const manifest = '**/browser-engine/release.json'
  const lost = (route: Route) => route.abort('failed')
  await page.route(manifest, lost)
  await page.reload()
  const offer = page.getByRole('dialog', { name: 'Game in progress' })
  await expect(offer).toContainText('Your save is still here.', { timeout: 30_000 })
  expect(await savedJournal(page)).toEqual(saved)
  await page.screenshot({ path: testInfo.outputPath('saved-game-retry.png') })

  await page.unroute(manifest, lost)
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

  // A second reload before the player makes another decision still verifies a checkpoint. A newer
  // engine is live by then, and the game stays on its own.
  expect((await savedJournal(page))?.checkpoint).not.toBeNull()
  engines.replace()
  await page.reload({ waitUntil: 'domcontentloaded' })
  await expect
    .poll(() => page.evaluate(() => window.__greState?.()?.positionKey), { timeout: 120_000 })
    .toBe(resumed.positionKey)
  await horizon(page)
  const continued = await state(page)
  expect(await engineBuild(page)).toBe(engines.earlier)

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
  const incompatible = await savedJournal(page, 'incompatible')
  await page.reload({ waitUntil: 'domcontentloaded' })
  await expect(offer).toContainText('This version can’t open your saved game.', {
    timeout: 120_000,
  })
  await expect(offer.getByRole('button')).toHaveText('Let it go')
  expect(await savedJournal(page)).toEqual(incompatible)
  expect((await page.evaluate(() => window.__greState?.()))?.horizon ?? null).toBeNull()
  await page.screenshot({ path: testInfo.outputPath('saved-game-incompatible.png') })

  await offer.getByRole('button', { name: 'Let it go' }).click()
  await expect.poll(() => savedJournal(page)).toBeNull()
})
