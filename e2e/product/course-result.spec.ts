import { expect, test, type Page } from '@playwright/test'
import { ResultType } from '../../client/src/engine/generated/gre'
import { hideCardArt } from '../support/card-art'

async function terminalCourse(page: Page, result: ResultType = ResultType.WinLoss, game = 0) {
  await page.route('**/api/auth/me', (route) =>
    route.fulfill({ json: { playerId: 'course-player', guest: false } }),
  )
  await page.addInitScript(() =>
    localStorage.setItem('forge:gre:priority-flag:hideCardArt', 'true'),
  )
  await page.goto('/play/game')
  await page.evaluate(
    async ({ result, game, winningTeamId }) => {
      const sessionPath = '/src/engine/runtime/gre-session.ts'
      const storePath = '/src/engine/runtime/gre-store.ts'
      const { greSession } = await import(sessionPath)
      const { greStore } = await import(storePath)
      greSession.connectBrowser = async () => 'browser-course-ui'
      greSession.startBrowser({
        courseEvent: 'QuickDraft_FDN_20260223',
        courseSeed: 1,
        courseGame: game,
        gameType: 'draft',
        seat1Deck: '40 Plains',
        seat2Deck: '40 Forest',
        returnPath: '/play/limited',
      })
      greStore.connectSource(
        { canSend: true, isOpen: true, start() {}, stop() {}, send() {} },
        {
          execution: 'browser',
          matchId: 'browser-course-ui',
          gameType: 'draft',
          fetchCardMeta: async () => new Map(),
        },
      )
      greStore.applyGsmPayload({
        gameStateMessage: {
          type: 1,
          gameStateId: 1,
          players: [
            { systemSeatNumber: 1, teamId: 1, lifeTotal: 20 },
            { systemSeatNumber: 2, teamId: 2, lifeTotal: 0 },
          ],
          gameInfo: {
            stage: 3,
            results: [{ scope: 2, result, winningTeamId, reason: 1 }],
          },
        },
      })
      greStore.publish()
    },
    { result, game, winningTeamId: result === ResultType.WinLoss ? 1 : 0 },
  )
  await expect(page).toHaveURL(/\/match\/draft$/)
}

test('course save failure blocks a new game, warns on leave, and retries the same receipt', async ({
  page,
}) => {
  const reports: unknown[] = []
  const record = (revision: number, wins: number) => ({
    eventName: 'QuickDraft_FDN_20260223',
    revision,
    document: JSON.stringify({
      kind: 'draft',
      set: 'FDN',
      seed: 1,
      picks: [],
      catalogVersion: 'catalog',
      pool: [],
      deck: { mainDeck: [{ cardName: 'Plains', quantity: 40 }], sideboard: [] },
      botDecks: [],
      wins,
      losses: 0,
      phase: 'games',
    }),
  })
  await page.route('**/api/course-records/QuickDraft_FDN_20260223', async (route) => {
    if (route.request().method() === 'GET') {
      return route.fulfill({ json: record(3, 0) })
    }
    const body = route.request().postDataJSON() as { revision: number; document: string }
    reports.push({ revision: body.revision, ...JSON.parse(body.document) })
    if (reports.length === 1) {
      return route.fulfill({ status: 503 })
    }
    return route.fulfill({ json: record(4, 1) })
  })
  await terminalCourse(page)
  await expect(page.getByRole('button', { name: 'Retry saving result', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Play Again', exact: true })).toBeDisabled()
  page.once('dialog', (dialog) => dialog.dismiss())
  await page.getByRole('button', { name: 'Back to Play', exact: true }).click()
  await expect(page).toHaveURL(/\/match\/draft$/)
  await page.getByRole('button', { name: 'Retry saving result', exact: true }).click()
  await expect(
    page.getByText('Course result saved: 1 wins · 0 losses.', { exact: true }),
  ).toBeVisible()
  await expect(page.getByRole('button', { name: 'Play Again', exact: true })).toBeEnabled()
  expect(reports).toEqual([
    expect.objectContaining({ revision: 3, wins: 1, losses: 0 }),
    expect.objectContaining({ revision: 3, wins: 1, losses: 0 }),
  ])
})

test('unknown local course outcome is explicit and does not invent a report', async ({ page }) => {
  const reports: string[] = []
  page.on('request', (request) => {
    if (new URL(request.url()).pathname.startsWith('/api/course-records')) {
      reports.push(request.url())
    }
  })
  await terminalCourse(page, ResultType.None)
  await expect(
    page.getByText(
      'Course result is unavailable because the game outcome is unknown. No result has been saved.',
      { exact: true },
    ),
  ).toBeVisible()
  await expect(page.getByText('Saving course result…', { exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Play Again', exact: true })).toBeDisabled()
  expect(reports).toEqual([])
})

test('a draw at two losses keeps the saved draft deck available for another game', async ({
  page,
}) => {
  await hideCardArt(page)
  const event = 'QuickDraft_FDN_20260223'
  const document = {
    kind: 'draft',
    set: 'FDN',
    seed: 1,
    picks: [],
    catalogVersion: 'catalog',
    pool: [],
    deck: { mainDeck: [{ cardName: 'Plains', quantity: 40 }], sideboard: [] },
    botDecks: [],
    wins: 0,
    losses: 2,
    results: ['loss', 'loss'],
    phase: 'games',
  }
  let record = { eventName: event, revision: 3, document: JSON.stringify(document) }
  const writes: string[] = []
  await page.route('**/api/course-records', (route) => route.fulfill({ json: [record] }))
  await page.route(`**/api/course-records/${event}`, (route) => {
    if (route.request().method() === 'PUT') {
      const body = route.request().postDataJSON() as { document: string }
      writes.push(body.document)
      record = { ...record, revision: record.revision + 1, document: body.document }
    }
    return route.fulfill({ json: record })
  })
  await terminalCourse(page, ResultType.Draw, 2)
  const result = page.locator('[data-outcome="draw"]')
  await expect(result).toBeVisible()
  const playAgain = page.getByRole('button', { name: 'Play Again', exact: true })
  await expect(playAgain).toBeEnabled()
  await playAgain.click()

  const pool = page.getByRole('group', { name: event })
  await expect(pool.getByText('0-2', { exact: true })).toBeVisible()
  const play = pool.getByRole('button', { name: 'Play', exact: true })
  await expect(play).toBeEnabled()
  await play.click()
  await expect(page).toHaveURL(/\/match\/draft$/)
  expect(
    await page.evaluate(async () => {
      const sessionPath = '/src/engine/runtime/gre-session.ts'
      const { greSession } = await import(sessionPath)
      return greSession.snapshot().config
    }),
  ).toMatchObject({ seat1Deck: '[Deck]\n40 Plains', courseGame: 2, courseSeed: 1 })
  expect(writes).toEqual([])
})
