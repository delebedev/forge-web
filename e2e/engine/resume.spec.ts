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

async function resumeAfterReload(page: Page, info: TestInfo, game: Case) {
  const events = await recordAnalytics(page)
  const refused = refusedReplayChunks(page)
  // Puzzles keep no replay; a constructed match streams its journal as it is played.
  const uploads = 'format' in game.start
  const before = await playTo(page, game)
  const storedBefore = uploads ? await storedJournal(page, 0) : 0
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
  // The resumed match's upload continues the journal stored before the reload.
  const storedResumed = uploads ? await storedJournal(page, storedBefore) : 0
  // Played on past the resume's own handshake, the match resumes on a second reload too.
  const again = await state(page)
  await page.reload()
  await expectSameMatch(page, again)
  if (uploads) {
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

test('a match keeps saving after the browser closes its storage connection', async ({ page }) => {
  test.setTimeout(900_000)
  // A browser closes a connection under a live page after a storage error; `close` leaves it the same.
  await page.addInitScript(() => {
    const open = IDBFactory.prototype.open
    const opened: IDBOpenDBRequest[] = []
    IDBFactory.prototype.open = function (...args) {
      const request = open.apply(this, args)
      if (args[0] === 'forge-saved-match') {
        opened.push(request)
      }
      return request
    }
    Object.assign(window, {
      __closeSavedMatch: () => opened.splice(0).map((request) => request.result.close()).length,
    })
  })
  const events = await recordAnalytics(page)
  await playTo(page, CASES[1]!)
  const closed = await page.evaluate(() =>
    (window as unknown as { __closeSavedMatch(): number }).__closeSavedMatch(),
  )
  expect(closed).toBeGreaterThan(0)
  await playOne(page)
  const before = await state(page)
  await page.reload()
  await expectSameMatch(page, before)
  const resumes = (await events(true)).filter((event) => event.name === 'game-resume')
  expect(resumes.map((event) => event.data?.['outcome'])).toEqual(['started', 'resumed'])
})

test('a match page reloaded while the game loads starts the game', async ({ page }) => {
  test.setTimeout(900_000)
  const events = await recordAnalytics(page)
  await signIn(page, 'browser-resume')
  await pinSeed(page, 42)
  let release = () => {}
  const held = new Promise<void>((resolve) => (release = resolve))
  // The engine's files wait, so the reload lands before any match exists.
  await page.route('**/*.wasm*', async (route) => {
    await held
    await route.continue().catch(() => {})
  })
  const started = startGame(page, { format: 'Constructed', seed: 42 }).catch(() => {})
  await page.waitForURL('**/match/constructed')
  await expect(page.getByRole('status').first()).toBeVisible()
  await page.reload()
  release()
  await started
  await horizon(page)
  const recorded = await events(true)
  expect(recorded.filter((event) => event.name === 'game-resume')).toEqual([])
  expect(
    recorded.some(
      (event) => event.data?.['stage'] === 'retry' && event.data?.['reason'] === 'reload',
    ),
  ).toBe(true)
})

for (const stop of [
  {
    name: 'match page',
    start: { format: 'Constructed', seed: 42 },
    playing: '**/match/constructed',
    ends: /\/play\/game$/,
    again: 'Start game',
  },
  {
    name: 'puzzle',
    start: { puzzle: 'growth-curve-v1' },
    playing: '**/challenge/growth-curve-v1**',
    ends: /\/challenge\/growth-curve-v1/,
    again: 'Try again',
  },
] satisfies { name: string; start: GameStart; playing: string; ends: RegExp; again: string }[]) {
  test(`a ${stop.name} reloaded twice while the game loads stops`, async ({ page }) => {
    const events = await recordAnalytics(page)
    await signIn(page, 'browser-resume')
    // The engine's files never arrive, so no match ever exists.
    await page.route('**/*.wasm*', () => {})
    const started = startGame(page, stop.start).catch(() => {})
    const loading = async (stage: string) =>
      expect
        .poll(async () => (await events(true)).map((event) => event.data?.['stage']))
        .toContain(stage)
    await page.waitForURL(stop.playing)
    await loading('attempt')
    await page.reload()
    await loading('retry')
    await page.reload()

    await expect(page.getByText('Your game could not start.')).toBeVisible()
    await expect(page).toHaveURL(stop.ends)
    await expect(page.getByRole('button', { name: stop.again, exact: true })).toBeVisible()
    const stages = (await events(true))
      .filter((event) => event.name === 'browser-lifecycle')
      .map((event) => event.data?.['stage'])
    expect(stages).toEqual(['retry-stopped'])

    // The player's own start is a new launch.
    await page.getByRole('button', { name: stop.again, exact: true }).click()
    await loading('attempt')
    await page.close()
    await started
  })
}

test('a match page reloaded after its game ended goes to the start screen', async ({ page }) => {
  test.setTimeout(900_000)
  const events = await recordAnalytics(page)
  await playTo(page, { ...CASES[1]!, turn: 1 })
  await page.evaluate(() => window.__greActWait('concede'))
  await expect.poll(async () => (await state(page)).gameOver).toBe(true)
  await page.reload()
  await expect(page.getByRole('button', { name: 'Start game', exact: true })).toBeVisible()
  expect((await events(true)).filter((event) => event.name === 'game-resume')).toEqual([])
})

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
