import { expect, test, type Page, type TestInfo } from '@playwright/test'
import {
  horizon,
  pinSeed,
  playOne,
  startGame,
  state,
  type GameStart,
} from '../support/engine-match'
import { stubCardArt } from '../support/card-art'
import { recordAnalytics } from '../support/engine-runtime'
import { signIn } from '../support/sign-in'

/**
 * A browser match comes back after its page goes away: a reload of the match page resumes it
 * straight in, and a page opened anywhere else offers it. The match is saved as it is played, so
 * the board, the seed and the decisions are the ones the player left.
 */

type Case = { name: string; start: GameStart; turn: number }

// Card art stays off the board, so the journeys' screenshots and videos show none.
test.beforeEach(async ({ page }) => {
  await stubCardArt(page)
  await page.addInitScript(() =>
    localStorage.setItem('forge:gre:priority-flag:hideCardArt', 'true'),
  )
})

const CASES: Case[] = [
  { name: 'puzzle growth-curve-v1', start: { puzzle: 'growth-curve-v1' }, turn: 1 },
  { name: 'constructed turn 2', start: { format: 'Constructed', seed: 42 }, turn: 2 },
  // The player's advice runs by turn 5 here; it must leave the match's random stream alone.
  { name: 'constructed turn 5', start: { format: 'Constructed', seed: 42 }, turn: 5 },
]

/** The wider proof set, run with RESUME_PROOF=1: longer games for the resume time. */
const PROOF_CASES: Case[] = [10, 20].map((turn) => ({
  name: `constructed turn ${turn}`,
  start: { format: 'Constructed', seed: 42 },
  turn,
}))

async function playTo(page: Page, game: Case) {
  if ('format' in game.start) {
    await pinSeed(page, game.start.seed)
  }
  await signIn(page, 'browser-resume')
  await startGame(page, game.start)
  const keep = page.getByRole('button', { name: 'Keep hand', exact: true })
  if (await keep.isVisible()) {
    await keep.click()
    await horizon(page)
  }
  let current = await state(page)
  for (let played = 0; current.turn < game.turn && !current.gameOver && played < 900; played++) {
    await playOne(page)
    current = await state(page)
  }
  test.skip(current.gameOver, `game ended at turn ${current.turn}`)
  // One more play, so the save holds an answer after the last turn began.
  await playOne(page)
  return state(page)
}

async function expectSameMatch(page: Page, before: Awaited<ReturnType<typeof state>>) {
  await expect
    .poll(() => page.evaluate(() => window.__greState?.()?.positionKey), { timeout: 240_000 })
    .toBe(before.positionKey)
  const after = await state(page)
  expect(after.turn).toBe(before.turn)
  expect(after.actions).toEqual(before.actions)
  expect(after.counts).toEqual(before.counts)
  expect(after.diagnostics.errorCount).toBe(0)
}

async function resumeAfterReload(page: Page, info: TestInfo, game: Case) {
  const events = await recordAnalytics(page)
  const before = await playTo(page, game)
  const path = new URL(page.url()).pathname
  await page.screenshot({ path: info.outputPath('before.png') })
  const throttle = Number(process.env['RESUME_CPU_THROTTLE'] ?? 0)
  if (throttle > 1) {
    // A phone-class CPU for the resume only (Chromium).
    const cdp = await page.context().newCDPSession(page)
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: throttle })
  }
  const began = Date.now()
  await page.reload()
  try {
    await expectSameMatch(page, before)
  } catch (error) {
    const failed = (await events(true)).filter((event) => event.name === 'game-resume')
    console.log(`resume-events ${JSON.stringify(failed)}`)
    throw error
  }
  const resumeMs = Date.now() - began
  expect(new URL(page.url()).pathname).toBe(path)
  // Where the time went: the engine's start (compile included), then the replay.
  const recorded = await events(true)
  const resumed = recorded.find(
    (event) => event.name === 'game-resume' && event.data?.['outcome'] === 'resumed',
  )
  expect(resumed?.data).toMatchObject({ via: 'reload' })
  const ready = recorded.find(
    (event) => event.name === 'browser-lifecycle' && event.data?.['stage'] === 'runtime-ready',
  )
  await page.screenshot({ path: info.outputPath('resumed.png') })
  // The resumed match plays on.
  await playOne(page)
  const result = {
    name: game.name,
    turn: before.turn,
    gsId: before.gsId,
    resumeMs,
    sessionMs: resumed?.data?.['duration_ms'],
    replayMs: resumed?.data?.['replay_ms'],
    inputs: resumed?.data?.['inputs'],
    compileMs: ready?.data?.['compile_ms'],
    engineReadyMs: ready?.data?.['duration_ms'],
  }
  info.annotations.push({ type: 'resume', description: JSON.stringify(result) })
  console.log(`resume-result ${JSON.stringify(result)}`)
  // Played on past the resume's own handshake, the match resumes on a second reload too.
  const again = await state(page)
  await page.reload()
  await expectSameMatch(page, again)
}

for (const game of CASES) {
  test(`a reloaded match page resumes the match (${game.name})`, async ({ page }, info) => {
    test.setTimeout(900_000)
    await resumeAfterReload(page, info, game)
  })
}

for (const game of process.env['RESUME_PROOF'] ? PROOF_CASES : []) {
  test(`resume proof: ${game.name}`, async ({ page }, info) => {
    test.setTimeout(3_600_000)
    await resumeAfterReload(page, info, game)
  })
}

test('a closed match is offered on the next visit, and resumes', async ({ context, page }) => {
  test.setTimeout(900_000)
  const before = await playTo(page, CASES[0]!)
  await page.close()
  const next = await context.newPage()
  await next.goto('/play/game?traffic=smoke')
  const offer = next.getByRole('dialog', { name: 'Game in progress' })
  await expect(offer).toBeVisible()
  await offer.getByRole('button', { name: 'Resume', exact: true }).click()
  await expectSameMatch(next, before)
})

test('letting a saved match go forgets it', async ({ page }) => {
  test.setTimeout(900_000)
  await playTo(page, CASES[0]!)
  await page.goto('/play/game?traffic=smoke')
  const offer = page.getByRole('dialog', { name: 'Game in progress' })
  await offer.getByRole('button', { name: 'Let it go', exact: true }).click()
  await expect(offer).toBeHidden()
  await page.reload()
  await expect(page.getByRole('button', { name: 'Start game', exact: true })).toBeVisible()
  await expect(offer).toBeHidden()
})

test('a match saved by another engine release ends on the start screen', async ({ page }) => {
  test.setTimeout(900_000)
  const before = await playTo(page, CASES[0]!)
  // The saved match names the engine release it was played on; the page now runs another.
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('forge-saved-match')
        open.onerror = () => reject(open.error)
        open.onsuccess = () => {
          const tx = open.result.transaction('meta', 'readwrite')
          const store = tx.objectStore('meta')
          const read = store.get('current')
          read.onsuccess = () => {
            const meta = read.result
            meta.config.engineBuild = 'an-older-engine'
            store.put(meta, 'current')
          }
          tx.oncomplete = () => resolve()
          tx.onerror = () => reject(tx.error)
        }
      }),
  )
  await page.reload()
  // A puzzle's start screen is the puzzle, from its first turn.
  await horizon(page)
  const fresh = await state(page)
  expect(fresh.gsId).toBeLessThan(before.gsId)
  expect(fresh.diagnostics.errorCount).toBe(0)
  await expect(page.getByRole('dialog', { name: 'Game in progress' })).toBeHidden()
})

test('a resumed match keeps its phase rail stops', async ({ page }) => {
  test.setTimeout(900_000)
  const before = await playTo(page, CASES[0]!)
  // The phone layout keeps a second, hidden rail; the visible one is the turn phases navigation.
  const rail = page
    .getByRole('navigation', { name: 'Turn phases' })
    .getByTitle('Set stops in Beginning', { exact: true })
  const ownUpkeep = page.getByRole('button', { name: 'Your Upkeep stop', exact: true })
  await rail.click()
  await expect(ownUpkeep).toHaveAttribute('aria-pressed', 'false')
  await ownUpkeep.click()
  await expect(ownUpkeep).toHaveAttribute('aria-pressed', 'true')
  await rail.click()
  await page.reload()
  await expectSameMatch(page, before)
  await rail.click()
  await expect(ownUpkeep).toHaveAttribute('aria-pressed', 'true')
})
