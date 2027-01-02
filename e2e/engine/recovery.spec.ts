import { expect, test, type Page, type Worker } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { authoredPuzzle } from '../../server/contract/authored-puzzle'
import { hideCardArt } from '../support/card-art'
import { answerOne, horizon, playOne, startGame, state } from '../support/engine-match'
import { ENGINE_WORKER } from '../support/engine-worker'
import { signIn } from '../support/sign-in'

async function failWorkerOnNextAnswer(page: Page): Promise<void> {
  const worker = page.workers().find((candidate) => ENGINE_WORKER.test(candidate.url()))
  expect(worker).toBeDefined()
  await failOnNextSend(worker!)
}

async function failOnNextSend(worker: Worker): Promise<void> {
  await worker.evaluate(() => {
    const fail = (event: MessageEvent) => {
      if (event.data.type !== 'send') {
        return
      }
      self.removeEventListener('message', fail)
      setTimeout(() => {
        throw new Error('Recovery check: engine worker killed')
      }, 0)
    }
    self.addEventListener('message', fail)
  })
}

/** Sends the answer that kills the worker, and stops waiting for its board once `shown` holds. */
async function answerUntil(page: Page, shown: () => Promise<void>): Promise<void> {
  const stopped = new AbortController()
  await Promise.all([answerOne(page, stopped.signal), shown().finally(() => stopped.abort())])
}

// One worker death carries the game on past the last answer; a second death at the same answer must
// leave a recoverable match whose replacement worker accepts a move.
test('recover after the engine worker dies (puzzle growth-curve-v1)', async ({ page }, info) => {
  test.setTimeout(900_000)
  await hideCardArt(page)
  await signIn(page, 'browser-recovery')
  const id = 'growth-curve-v1'
  const fixture = readFileSync(new URL(`../fixtures/${id}.pzl`, import.meta.url), 'utf8')
  const puzzle = { ...authoredPuzzle(id, fixture), date: '2000-01-01' }
  await page.route(`**/api/puzzles/${id}`, (route) => route.fulfill({ json: puzzle }))
  await startGame(page, { puzzle: id })
  const opening = await state(page)
  const recover = page.getByRole('button', { name: 'Recover game', exact: true })

  await failWorkerOnNextAnswer(page)
  await answerUntil(page, async () => {
    await expect(page.getByText('The game engine stopped. Restoring your game…')).toBeVisible({
      timeout: 120_000,
    })
    await page.screenshot({ path: info.outputPath('crash-retry.png') })
  })
  await expect
    .poll(async () => (await state(page)).positionKey, { timeout: 240_000 })
    .not.toBe(opening.positionKey)
  await horizon(page)
  await expect(recover).toBeHidden()
  const before = await state(page)
  expect(before.matchId).toBe(opening.matchId)
  expect(before.positionKey).not.toBe(opening.positionKey)
  expect(before.horizon).not.toBeNull()

  await failWorkerOnNextAnswer(page)
  // The retry's worker dies too, as it replays the game.
  page.once('worker', (worker) => void failOnNextSend(worker))
  await answerUntil(page, () => expect(recover).toBeVisible({ timeout: 240_000 }))
  await recover.click()
  const resume = page.getByRole('button', { name: 'Continue game', exact: true })
  await expect(resume).toBeVisible({ timeout: 245_000 })
  await expect
    .poll(async () => (await state(page)).positionKey, { timeout: 30_000 })
    .toBe(before.positionKey)
  const recovered = await state(page)
  expect(recovered).toMatchObject({
    actions: before.actions,
    gameOver: false,
  })
  expect(recovered.horizon).not.toBeNull()

  await resume.click()
  await playOne(page)
  const next = await state(page)
  expect(next.matchId).toBe(recovered.matchId)
  expect(next.horizon?.promptKey).not.toBe(recovered.horizon?.promptKey)
  expect(next.diagnostics.errorCount).toBe(0)
})
