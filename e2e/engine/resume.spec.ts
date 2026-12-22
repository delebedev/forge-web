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
import type { TranscriptBundle } from '../../client/src/engine/replay/gre-transcript'

/**
 * A browser match comes back after its page goes away: a reload of the match page resumes it
 * straight in, and a page opened anywhere else offers it. The match is saved as it is played, so
 * the board, the seed and the decisions are the ones the player left.
 */

type Case = { name: string; start: GameStart; turn: number; twice?: boolean }

// Card art stays off the board, so the journeys' screenshots and videos show none.
test.beforeEach(async ({ page }) => {
  await stubCardArt(page)
  await page.addInitScript(() =>
    localStorage.setItem('forge:gre:priority-flag:hideCardArt', 'true'),
  )
})

const CASES: Case[] = [
  { name: 'constructed turn 2', start: { format: 'Constructed', seed: 42 }, turn: 2 },
  // The player's advice runs by turn 5 here; it must leave the match's random stream alone. Played
  // on past the resume's own handshake, the match resumes on a second reload too.
  { name: 'constructed turn 5', start: { format: 'Constructed', seed: 42 }, turn: 5, twice: true },
]

/** The wider proof set, run with RESUME_PROOF=1: longer games for the resume time. */
const PROOF_CASES: Case[] = [10, 20].map((turn) => ({
  name: `constructed turn ${turn}`,
  start: { format: 'Constructed', seed: 42 },
  turn,
  twice: true,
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

/** Replay chunks the server refused on this page, across its reloads. */
function refusedReplayChunks(page: Page): string[] {
  const refused: string[] = []
  page.on('response', (response) => {
    if (/^\/api\/browser-replays\/[^/]+\/chunks$/.test(new URL(response.url()).pathname)) {
      if (!response.ok()) {
        refused.push(
          `${response.status()} after seq ${response.request().headers()['x-replay-after-seq']}`,
        )
      }
    }
  })
  return refused
}

/**
 * The server's journal of the match once it holds more than `after` events: one unbroken sequence
 * whose events name stored batches. Returns its last sequence number.
 */
async function storedJournal(page: Page, after: number): Promise<number> {
  const matchId = await page.evaluate(() => window.__greState!()!.matchId)
  const token = test.info().config.metadata['operatorToken'] as string
  let replay: TranscriptBundle | null = null
  await expect
    .poll(
      async () => {
        const response = await page.request.get(
          `/api/operator/replays/${encodeURIComponent(matchId)}`,
          { headers: { Authorization: `Bearer ${token}` } },
        )
        replay = response.ok() ? ((await response.json()) as TranscriptBundle) : null
        return replay?.events?.at(-1)?.seq ?? 0
      },
      { timeout: 60_000 },
    )
    .toBeGreaterThan(after)
  const stored = (replay as TranscriptBundle | null)!
  const events = stored.events ?? []
  expect(events.map((event) => event.seq)).toEqual(events.map((_, index) => index + 1))
  // Answers sent before the engine's first frames, such as the opening handshake, name batch 0.
  const named = (index: number) => index >= 0 && index < Math.max(stored.batches.length, 1)
  expect(events.every((event) => named(event.batchIndex))).toBe(true)
  return events.at(-1)!.seq
}

// The phone layout keeps a second, hidden rail; the visible one is the turn phases navigation.
const phaseRail = (page: Page) =>
  page
    .getByRole('navigation', { name: 'Turn phases' })
    .getByTitle('Set stops in Beginning', { exact: true })
const upkeepStop = (page: Page) =>
  page.getByRole('button', { name: 'Your Upkeep stop', exact: true })

/** Turns the player's upkeep stop on, a setting only the engine's replay can bring back. */
async function setUpkeepStop(page: Page) {
  await phaseRail(page).click()
  await expect(upkeepStop(page)).toHaveAttribute('aria-pressed', 'false')
  await upkeepStop(page).click()
  await expect(upkeepStop(page)).toHaveAttribute('aria-pressed', 'true')
  await phaseRail(page).click()
}

async function resumeAfterReload(page: Page, info: TestInfo, game: Case) {
  const events = await recordAnalytics(page)
  const refused = refusedReplayChunks(page)
  const before = await playTo(page, game)
  await setUpkeepStop(page)
  // The match streams its journal to the server as it is played.
  const storedBefore = await storedJournal(page, 0)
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
  await phaseRail(page).click()
  // The stop the player set is back, and the match plays on.
  await expect(upkeepStop(page)).toHaveAttribute('aria-pressed', 'true')
  await phaseRail(page).click()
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
  // The resumed match's upload continues the journal stored before the reload.
  const storedResumed = await storedJournal(page, storedBefore)
  if (game.twice) {
    const again = await state(page)
    await page.reload()
    await expectSameMatch(page, again)
    await playOne(page)
    await storedJournal(page, storedResumed)
  }
  expect(refused).toEqual([])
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
  const before = await playTo(page, {
    name: 'puzzle growth-curve-v1',
    start: { puzzle: 'growth-curve-v1' },
    turn: 1,
  })
  await page.close()
  const next = await context.newPage()
  await next.goto('/play/game?traffic=smoke')
  const offer = next.getByRole('dialog', { name: 'Game in progress' })
  await expect(offer).toBeVisible()
  await offer.getByRole('button', { name: 'Resume', exact: true }).click()
  await expectSameMatch(next, before)
})
