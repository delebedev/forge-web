import { expect, test, type Page, type TestInfo } from '@playwright/test'
import { ENGINE_WORKER } from '../support/engine-worker'
import {
  answerOne,
  horizon,
  pinSeed,
  playOne,
  startGame as start,
  state,
  type GameStart,
} from '../support/engine-match'
import { stubCardArt } from '../support/card-art'
import { signIn } from '../support/sign-in'

/**
 * Recover game after the engine worker dies mid-game. The advisor plays the player's side, so the
 * journal holds real plays and AI turns; the worker then dies on the player's next answer (or
 * while the AI acts), and the recovered match must show the board the player last answered from.
 */

// Card art stays off the board, so the journeys' screenshots show none.
test.beforeEach(async ({ page }) => {
  await stubCardArt(page)
  await page.addInitScript(() =>
    localStorage.setItem('forge:gre:priority-flag:hideCardArt', 'true'),
  )
})

type Kill = 'answer' | 'ai-turn'
type Case = {
  name: string
  start: GameStart
  /** Play until this turn, then kill. */
  turn: number
  kill: Kill
  /** Kill on the answer to a prompt that is not a priority pass, the first one at or after `turn`. */
  openPrompt?: boolean
  /** Kill on the opening hand's Keep, before the match has any saved decision. */
  opening?: boolean
}

/** A puzzle: clients before puzzle recovery offer no Recover. */
const CI_CASES: Case[] = [
  { name: 'puzzle growth-curve-v1', start: { puzzle: 'growth-curve-v1' }, turn: 1, kill: 'answer' },
]

/** The wider set, which runs nightly and when the engine changes. */
const NIGHTLY_CASES: Case[] = [
  {
    name: 'constructed opening hand',
    start: { format: 'Constructed', seed: 42 },
    turn: 0,
    kill: 'answer',
    opening: true,
  },
  {
    name: 'constructed turn 4',
    start: { format: 'Constructed', seed: 42 },
    turn: 4,
    kill: 'answer',
  },
  ...[7, 1234, 99, 2026, 31337].map((seed, index) => ({
    name: `constructed turn ${3 + index} seed ${seed}`,
    start: { format: 'Constructed' as const, seed },
    turn: 3 + index,
    kill: 'answer' as const,
  })),
  ...[843522759, 5, 77].map((seed, index) => ({
    name: `commander turn ${3 + 2 * index} seed ${seed}`,
    start: { format: 'Commander' as const, seed },
    turn: 3 + 2 * index,
    kill: 'answer' as const,
  })),
  ...[42, 8, 4242, 606].map((seed, index) => ({
    name: `constructed AI turn ${4 + index} seed ${seed}`,
    start: { format: 'Constructed' as const, seed },
    turn: 4 + index,
    kill: 'ai-turn' as const,
  })),
  ...[11, 12].map((seed) => ({
    name: `commander AI turn 6 seed ${seed}`,
    start: { format: 'Commander' as const, seed },
    turn: 6,
    kill: 'ai-turn' as const,
  })),
  ...[3, 19].map((seed, index) => ({
    name: `long constructed turn ${12 + 4 * index} seed ${seed}`,
    start: { format: 'Constructed' as const, seed },
    turn: 12 + 4 * index,
    kill: 'answer' as const,
  })),
  ...[21, 23].map((seed) => ({
    name: `constructed open prompt seed ${seed}`,
    start: { format: 'Constructed' as const, seed },
    turn: 3,
    kill: 'answer' as const,
    openPrompt: true,
  })),
  {
    name: 'puzzle hold-the-wall-v1',
    start: { puzzle: 'hold-the-wall-v1' },
    turn: 1,
    kill: 'answer',
  },
]

/** The worker throws on the player's next answer, or (`ai-turn`) once the AI has had a moment to act. */
async function armKill(page: Page, kill: Kill): Promise<void> {
  const worker = page.workers().find((candidate) => ENGINE_WORKER.test(candidate.url()))
  expect(worker).toBeDefined()
  await worker!.evaluate(
    (delay) => {
      const fail = (event: MessageEvent) => {
        if (event.data.type !== 'send') {
          return
        }
        self.removeEventListener('message', fail)
        setTimeout(() => {
          throw new Error('Recovery check: engine worker killed')
        }, delay)
      }
      self.addEventListener('message', fail)
    },
    kill === 'ai-turn' ? 400 : 0,
  )
}

async function recoverMidGame(page: Page, info: TestInfo, game: Case) {
  if ('format' in game.start) {
    await pinSeed(page, game.start.seed)
  }
  await signIn(page, 'browser-recovery')
  await start(page, game.start)
  const keep = page.getByRole('button', { name: 'Keep hand', exact: true })
  if (!game.opening && (await keep.isVisible())) {
    await keep.click()
    await horizon(page)
  }
  let current = await state(page)
  // `ai-turn` answers the player's last priority before the AI's turn, so the AI is acting when
  // the worker dies.
  const ready = () =>
    current.turn >= game.turn &&
    (!game.openPrompt || (current.horizon?.kind ?? 'actions') !== 'actions') &&
    (game.kill !== 'ai-turn' || current.activeSeat !== current.viewerSeat)
  for (let played = 0; !ready() && !current.gameOver && played < 600; played++) {
    await playOne(page)
    current = await state(page)
  }
  test.skip(current.gameOver, `game ended at turn ${current.turn} before the kill`)
  expect(ready(), `${game.name}: reached turn ${current.turn}`).toBe(true)
  const before = current
  await page.screenshot({ path: info.outputPath('before.png') })
  await armKill(page, game.kill)
  // The answer kills the worker, so the board never moves on: stop driving once Recover shows.
  const stopped = new AbortController()
  const recover = page.getByRole('button', { name: 'Recover game', exact: true })
  await Promise.all([
    game.opening ? keep.click() : answerOne(page, stopped.signal),
    expect(recover)
      .toBeVisible({ timeout: 120_000 })
      .finally(() => stopped.abort()),
  ])
  const began = Date.now()
  await recover.click()
  await expect(page.getByRole('button', { name: 'Continue game', exact: true })).toBeVisible({
    timeout: 245_000,
  })
  const recoveryMs = Date.now() - began
  await expect
    .poll(async () => (await state(page)).positionKey, { timeout: 30_000 })
    .toBe(before.positionKey)
  const after = await state(page)
  expect(after.actions).toEqual(before.actions)
  expect(after.counts).toEqual(before.counts)
  expect(after.diagnostics.errorCount).toBe(0)
  await page.screenshot({ path: info.outputPath('recovered.png') })
  // The recovered match plays on.
  await page.getByRole('button', { name: 'Continue game', exact: true }).click()
  if (game.opening) {
    await keep.click()
    await horizon(page)
  } else {
    await playOne(page)
  }
  const result = {
    name: game.name,
    turn: before.turn,
    kill: game.kill,
    prompt: before.horizon?.kind,
    gsId: before.gsId,
    recoveryMs,
  }
  info.annotations.push({ type: 'recovery', description: JSON.stringify(result) })
  console.log(`recovery-result ${JSON.stringify(result)}`)
}

for (const game of CI_CASES) {
  test(`recover after the engine worker dies (${game.name})`, async ({ page }, info) => {
    test.setTimeout(900_000)
    await recoverMidGame(page, info, game)
  })
}

for (const game of NIGHTLY_CASES) {
  test(`recovery proof: ${game.name}`, { tag: '@nightly' }, async ({ page }, info) => {
    test.setTimeout(1_800_000)
    await recoverMidGame(page, info, game)
  })
}
