import { expect, test, type Page } from '@playwright/test'
import { hideCardArt } from '../support/card-art'
import { answerOne, playOne, startGame, state } from '../support/engine-match'
import { ENGINE_WORKER } from '../support/engine-worker'
import { signIn } from '../support/sign-in'

async function failWorkerOnNextAnswer(page: Page): Promise<void> {
  const worker = page.workers().find((candidate) => ENGINE_WORKER.test(candidate.url()))
  expect(worker).toBeDefined()
  await worker!.evaluate(() => {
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

// A real worker failure must leave a recoverable match whose replacement worker accepts a move.
test('recover after the engine worker dies (puzzle growth-curve-v1)', async ({ page }) => {
  test.setTimeout(900_000)
  await hideCardArt(page)
  await signIn(page, 'browser-recovery')
  await startGame(page, { puzzle: 'growth-curve-v1' })
  const opening = await state(page)
  await playOne(page)
  const before = await state(page)
  expect(before.positionKey).not.toBe(opening.positionKey)
  expect(before.horizon).not.toBeNull()

  await failWorkerOnNextAnswer(page)
  const stopped = new AbortController()
  const recover = page.getByRole('button', { name: 'Recover game', exact: true })
  // The failed answer cannot advance the board. Stop waiting for it once Recover is visible.
  await Promise.all([
    answerOne(page, stopped.signal),
    expect(recover)
      .toBeVisible({ timeout: 120_000 })
      .finally(() => stopped.abort()),
  ])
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
