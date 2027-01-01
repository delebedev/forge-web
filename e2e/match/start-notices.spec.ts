import { expect, test, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { authoredPuzzle } from '../../server/contract/authored-puzzle'
import {
  ClientMessageType,
  GameStage,
  MatchScope,
  ResultType,
} from '../../client/src/engine/generated/gre'
import { pageAnswer } from '../../tools/browser-driver/page-answer'
import { ENGINE_WORKER } from '../support/engine-worker'
import { stubCardArt } from '../support/card-art'
import { openPuzzleEmbed } from '../support/puzzle-embed'

/**
 * What the start screen and the match page offer when no engine runs: a browser that cannot run
 * one, a cancelled download, a release that does not arrive, a start that keeps dying, a saved
 * match let go, a private table. These need the page's
 * own checks, routes and buttons wired together, and no engine, server or game.
 */

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const puzzleId = 'growth-curve-v1'
const puzzleText = readFileSync(
  new URL(`../../server/puzzle-seed/${puzzleId}.pzl`, import.meta.url),
  'utf8',
)
const { name, mission, cover, theme, difficulty } = authoredPuzzle(puzzleId, puzzleText)
const puzzleFeed = () => {
  const asOf = new Date().toISOString()
  return {
    asOf,
    date: asOf.slice(0, 10),
    dailyId: puzzleId,
    puzzles: [{ id: puzzleId, name, mission, cover, theme, difficulty }],
  }
}

let workers: string[] = []

test.beforeEach(async ({ page }) => {
  workers = []
  page.on('worker', (worker) => workers.push(worker.url()))
  await stubCardArt(page)
  await page.route(
    (url) => url.pathname.startsWith('/api/'),
    (route) => {
      const path = new URL(route.request().url()).pathname
      if (path === '/api/puzzles') {
        return route.fulfill({ json: puzzleFeed() })
      }
      if (path === `/api/puzzles/${puzzleId}`) {
        return route.fulfill({ contentType: 'text/plain', body: puzzleText })
      }
      return route.fulfill(
        path.startsWith('/api/friends') ? { json: { enabled: true } } : { status: 204 },
      )
    },
  )
})

test.afterEach(() => expect(workers.filter((url) => ENGINE_WORKER.test(url))).toEqual([]))

test('a browser without Web Workers cannot start, and can check again', async ({ page }) => {
  await page.addInitScript(() =>
    Object.defineProperty(window, 'Worker', { value: undefined, configurable: true }),
  )
  await page.goto('/play/game')
  await expect(button(page, 'Browser unavailable')).toBeDisabled()
  const notice = page.getByRole('status').filter({ hasText: 'Web Workers are unavailable' })
  await notice.getByRole('button', { name: 'Check browser again', exact: true }).click()
  await expect(notice).toBeVisible()
  await expect(button(page, 'Browser unavailable')).toBeDisabled()
})

test('a browser without WasmGC is told to update, in Play and in a challenge', async ({ page }) => {
  // Every engine feature probe fails, as in a browser without WasmGC or exception handling.
  await page.addInitScript(() => (WebAssembly.validate = () => false))
  await page.goto('/play/game')
  await expect(button(page, 'Browser unavailable')).toBeDisabled()
  await expect(page.getByRole('status').filter({ hasText: "can't run the game" })).toContainText(
    'Update it',
  )

  // A challenge opens straight into the match page, which must not start an engine either.
  await page.goto('/challenge/growth-curve-v1')
  const panel = page.getByRole('alert').filter({ hasText: "This browser can't run the game" })
  await panel.getByRole('button').click()
  await expect(page).not.toHaveURL(/growth-curve-v1/)
})

test('a start can be cancelled while the engine downloads', async ({ page }) => {
  // The release never answers.
  await page.route('**/browser-engine/release.json', () => {})
  await page.goto('/play/game')
  await button(page, 'Start game').click()
  await expect(page).toHaveURL(/\/match\//)
  // A focusable wrapper would trap keyboard shortcuts after a click on empty board space.
  await expect(page.getByRole('main')).toBeAttached()
  expect(await page.getByRole('main').getAttribute('tabindex')).toBeNull()
  await button(page, 'Cancel').click()
  await expect(page).toHaveURL(/\/play\/game$/)
  await expect(button(page, 'Start game')).toBeEnabled()
  expect(await page.evaluate(() => window.__greState?.() ?? null)).toBeNull()
})

test('a loading note waits, counts foreground time and gives way to a retry notice', async ({
  page,
}) => {
  type NoteProbe = typeof window & { loadingNoteImpressions: unknown[] }
  const fixture = new URL('../support/loading-note-fixture.tsx', import.meta.url).pathname
  const text = 'A short note while the game opens.'
  await page.route('**/api/loading-messages', (route) =>
    route.fulfill({ json: [{ id: 'test-note', text, when: ['start'] }] }),
  )
  await page.addInitScript(() => {
    const impressions: unknown[] = []
    Object.assign(window, { loadingNoteImpressions: impressions })
    window.umami = {
      identify: () => {},
      track(name, data) {
        if (name === 'loading-message-shown') {
          impressions.push(data?.['message_id'])
        }
      },
    }
    Math.random = () => 0.5
  })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.clock.install()
  const start = async () => {
    await page.goto('/about')
    await pageAnswer(page, (url) => ({ answer: import(url).then(() => true) }), `/@fs${fixture}`)
    await button(page, 'Start loading').click({ force: true })
    await expect(page.getByRole('progressbar', { includeHidden: true })).toBeAttached()
  }
  const visibility = (hidden: boolean) =>
    page.evaluate((hidden) => {
      Object.defineProperties(document, {
        hidden: { configurable: true, value: hidden },
        visibilityState: { configurable: true, value: hidden ? 'hidden' : 'visible' },
      })
      document.dispatchEvent(new Event('visibilitychange'))
    }, hidden)
  const impressions = () => page.evaluate(() => (window as NoteProbe).loadingNoteImpressions)

  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1000)
  await start()
  const note = page.getByText(text, { exact: true })
  await page.clock.runFor(799)
  await expect(note).toHaveCount(0)
  await page.clock.runFor(1)
  await expect(note).toBeVisible()

  await page.clock.runFor(1000)
  await visibility(true)
  await page.clock.runFor(2000)
  expect(await impressions()).toEqual([])
  await visibility(false)
  await page.clock.runFor(1999)
  expect(await impressions()).toEqual([])
  await page.clock.runFor(1)
  expect(await impressions()).toEqual(['test-note'])
  await page.clock.runFor(2200)
  await expect(note).toHaveCount(0)
  expect(await impressions()).toEqual(['test-note'])

  await start()
  await page.clock.runFor(800)
  await expect(note).toBeVisible()
  await button(page, 'Retry connection').click({ force: true })
  await expect(page.getByText('Connection interrupted.')).toBeVisible()
  await expect(note).toHaveCount(0)
  await page.clock.runFor(2000)
  expect(await impressions()).toEqual([])
})

test('a release that cannot be fetched offers a retry and a way back', async ({ page }) => {
  let requests = 0
  await page.route('**/browser-engine/release.json', (route) => {
    requests++
    return route.fulfill({ status: 503 })
  })
  await page.goto('/play/game')
  await button(page, 'Start game').click()
  const alert = page.getByRole('alert').filter({ hasText: 'Browser game could not start' })
  await expect(alert).toContainText('Release manifest download failed (503)')
  const before = requests
  await alert.getByRole('button', { name: 'Retry in browser', exact: true }).click()
  await expect.poll(() => requests).toBeGreaterThan(before)
  await alert.getByRole('button', { name: 'Back to Play', exact: true }).click()
  await expect(page).toHaveURL(/\/play\/game$/)
  expect(await page.evaluate(() => sessionStorage.getItem('forge:gre:lastMatchConfig'))).toBeNull()
})

test('an embedded puzzle can retry a fixture download and return to its host', async ({ page }) => {
  const fixture = '**/api/puzzles/open-mana-v1'
  await page.route(fixture, (route) => route.fulfill({ status: 503 }))
  const iframe = await openPuzzleEmbed(page, 'open-mana-v1')
  const frame = iframe.contentFrame()
  const alert = frame.getByRole('alert')
  await expect(iframe).toHaveAttribute('data-phase', 'error')
  await expect(alert).toContainText('This position couldn’t be opened')
  const secondDownload = page.waitForRequest(fixture)
  await alert.getByRole('button', { name: 'Try again' }).click()
  await secondDownload
  await alert.getByRole('button', { name: 'Back to article' }).click()
  await expect(iframe).toHaveCount(0)
})

test('a puzzle list retries in place and keeps a loaded catalog through a failed refresh', async ({
  page,
}) => {
  let unavailable = true
  await page.route('**/api/puzzles', (route) =>
    route.fulfill(unavailable ? { status: 503 } : { json: puzzleFeed() }),
  )
  await page.goto('/puzzles')
  const alert = page.getByRole('alert').filter({ hasText: 'The puzzle list could not be loaded.' })
  await expect(alert).toBeVisible()
  unavailable = false
  await alert.getByRole('button', { name: 'Try again' }).click()
  const daily = page.getByRole('link', { name: 'Play daily puzzle' })
  await expect(daily).toHaveAttribute('href', `/challenge/${puzzleId}`)
  await expect(page).toHaveURL(/\/puzzles$/)
  unavailable = true
  const failedRefresh = page.waitForResponse(
    (response) => new URL(response.url()).pathname === '/api/puzzles' && response.status() === 503,
  )
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await failedRefresh
  await expect(daily).toBeVisible()
  await expect(alert).toHaveCount(0)
})

test('a puzzle whose reloaded start also died waits for the player', async ({ page }) => {
  let requests = 0
  // The release never answers, so a start gets no further than asking for it.
  await page.route('**/browser-engine/release.json', () => void requests++)
  await page.addInitScript(
    (text) =>
      sessionStorage.setItem(
        'forge:gre:lastMatchConfig',
        JSON.stringify({
          gameType: 'puzzle',
          challengeId: 'growth-curve-v1',
          puzzleText: text,
          execution: 'browser',
          attemptId: 'attempt-fixture',
          matchId: 'browser-fixture',
          reloadStarted: true,
        }),
      ),
    puzzleText,
  )
  await page.goto('/challenge/growth-curve-v1')
  const alert = page.getByRole('alert').filter({ hasText: 'Your game could not start.' })
  await expect(alert).toBeVisible()
  expect(requests).toBe(0)
  await alert.getByRole('button', { name: 'Try again', exact: true }).click()
  await expect.poll(() => requests).toBeGreaterThan(0)
})

test('a page the live engine keeps refusing offers a reload, not a retry', async ({ page }) => {
  // A release whose worker answers as the live one answers a page from an older release.
  const worker = 'web/refusing-worker.js'
  const url = '/browser-engine/objects/fixture/refusing-worker.js'
  await page.route('**/browser-engine/release.json', (route) =>
    route.fulfill({
      json: {
        schemaVersion: 2,
        releaseId: 'fixture',
        assets: [{ path: worker, url, bytes: 0, sha256: '' }],
        startupAssets: [],
        runtimes: { wasm: { worker, startupAssets: [] } },
      },
    }),
  )
  await page.route(`**${url}`, (route) =>
    route.fulfill({
      contentType: 'text/javascript',
      body: `onmessage = ({ data }) => {
        const refusal = { id: data.id, error: 'Forge Web was updated.', stalePage: true }
        postMessage({ event: 'reply', data: refusal })
      }`,
    }),
  )
  await page.goto('/play/game')
  // The refused page reloads itself before it says anything.
  let reloaded = page.waitForEvent('domcontentloaded')
  await button(page, 'Start game').click()
  await reloaded
  const alert = page.getByRole('alert').filter({ hasText: 'Forge Web was updated' })
  const reload = alert.getByRole('button', { name: 'Reload page', exact: true })
  await expect(reload).toBeVisible()
  await expect(button(page, 'Retry in browser')).toHaveCount(0)
  reloaded = page.waitForEvent('domcontentloaded')
  await reload.click()
  await reloaded
  // The start goes on after the reload, and is refused again.
  await expect(reload).toBeVisible()
})

async function installSavedMatch(page: Page, attemptId = 'saved-fixture', turn = 3) {
  await pageAnswer(
    page,
    ({ attemptId, turn, type }) => ({
      answer: (async () => {
        const wirePath = '/src/engine/wire/gre-proto.ts'
        const { buildGreWrapper } = await import(wirePath)
        // This fixture represents a game with a recorded answer, not just a handshake.
        const input = await buildGreWrapper({ type, respId: 2, gameStateId: 1 })
        const db = await new Promise<IDBDatabase>((resolve, reject) => {
          const open = indexedDB.open('forge-saved-match', 1)
          open.onupgradeneeded = () => {
            open.result.createObjectStore('meta')
            open.result.createObjectStore('inputs')
          }
          open.onsuccess = () => resolve(open.result)
          open.onerror = () => reject(open.error)
        })
        const write = db.transaction(['meta', 'inputs'], 'readwrite')
        const now = Date.now()
        write.objectStore('meta').put(
          {
            attemptId,
            config: {
              gameType: 'constructed',
              execution: 'browser',
              attemptId,
              deckId: 'precon:Red Burn',
              matchId: `browser-${attemptId}`,
            },
            startedAt: now,
            savedAt: now,
            turn,
            checkpoint: null,
          },
          'current',
        )
        write.objectStore('inputs').put(input, [attemptId, 0])
        await new Promise((resolve) => (write.oncomplete = resolve))
        db.close()
      })(),
    }),
    { attemptId, turn, type: ClientMessageType.PerformActionResp },
  )
}

async function holdSavedMatchRead(page: Page) {
  await page.addInitScript(() => {
    const read = Promise.withResolvers<void>()
    window.addEventListener('finish-save-read', () => read.resolve(), { once: true })
    const open = IDBFactory.prototype.open
    const success = Object.getOwnPropertyDescriptor(IDBRequest.prototype, 'onsuccess')!
    IDBFactory.prototype.open = function (name, version) {
      const request = open.call(this, name, version)
      if (name === 'forge-saved-match') {
        Object.defineProperty(request, 'onsuccess', {
          set(callback: (event: Event) => void) {
            success.set!.call(request, (event: Event) => {
              void read.promise.then(() => callback.call(request, event))
            })
          },
        })
      }
      return request
    }
  })
}

test('Start game waits for an unread save and offers the existing choice', async ({ page }) => {
  await page.route('**/browser-engine/release.json', () => {})
  await page.goto('/play/game')
  await installSavedMatch(page)
  // A tab that was frozen without a pagehide left a marker but cannot answer the ping.
  await page.evaluate(() =>
    localStorage.setItem(
      'forge:gre:liveMatches',
      JSON.stringify([
        {
          attemptId: 'saved-fixture',
          matchId: 'browser-saved-fixture',
          gameType: 'constructed',
          startedAt: Date.now(),
        },
      ]),
    ),
  )
  await holdSavedMatchRead(page)
  await page.reload({ waitUntil: 'domcontentloaded' })
  await button(page, 'Start game').click()
  const offer = page.getByRole('dialog', { name: 'Game in progress' })
  await expect(offer).toHaveCount(0)
  await expect(page).toHaveURL(/\/play\/game$/)

  await page.evaluate(() => window.dispatchEvent(new Event('finish-save-read')))
  await expect(offer.getByRole('button', { name: 'Resume', exact: true })).toBeVisible()
  await expect(offer).toContainText('Turn 3')
  await expect(page).toHaveURL(/\/play\/game$/)
  // Another tab can save a different match while the first offer is open.
  await installSavedMatch(page, 'another-save', 4)
  await offer.getByRole('button', { name: 'Let it go', exact: true }).click()
  await expect(offer).toContainText('Turn 4')
  await expect(page).toHaveURL(/\/play\/game$/)
  await offer.getByRole('button', { name: 'Let it go', exact: true }).click()
  await expect(page).toHaveURL(/\/match\/commander$/)
})

test('changing seats cancels the queued start from the old setup', async ({ page }) => {
  await page.route('**/browser-engine/release.json', () => {})
  await page.goto('/play/game')
  await installSavedMatch(page)
  await button(page, 'Start game').click()
  const offer = page.getByRole('dialog', { name: 'Game in progress' })
  await expect(offer).toBeVisible()
  await button(page, 'Four players').click()
  await offer.getByRole('button', { name: 'Let it go', exact: true }).click()
  await expect(offer).toBeHidden()
  await expect(page).toHaveURL(/\/play\/game$/)
  await button(page, 'Start game').click()
  await expect(page).toHaveURL(/\/match\/commander$/)
  const config = await page.evaluate(() =>
    JSON.parse(sessionStorage.getItem('forge:gre:lastMatchConfig') ?? 'null'),
  )
  expect(config.additionalAiDecks).toHaveLength(2)
})

async function submitLimitedDeck(page: Page, mode: 'draft' | 'sealed', eventName: string) {
  await pageAnswer(
    page,
    ({ mode, eventName }) => ({
      answer: (async () => {
        const recordsPath = '/src/shared/api/course-records.ts'
        const draftPath = '/src/features/limited/draft-store.ts'
        const sealedPath = '/src/features/limited/sealed-store.ts'
        const coursePath = '/src/features/limited/course.ts'
        const { saveCourse } = await import(recordsPath)
        const { emptyCourse } = await import(coursePath)
        const store =
          mode === 'draft'
            ? (await import(draftPath)).draftStore
            : (await import(sealedPath)).sealedStore
        const course = await saveCourse({
          eventName,
          revision: 0,
          document: { ...emptyCourse(mode, 'FDN', 1, 'test'), phase: 'deck_build' },
        })
        await store.editCourse(course)
        await store.submitDeck(
          Array.from({ length: 40 }, () => 'Plains'),
          [],
        )
      })(),
    }),
    { mode, eventName },
  )
}

test('resuming from a submitted draft deck does not start the draft when going Back', async ({
  page,
}) => {
  let holdRelease = false
  await page.route('**/browser-engine/release.json', (route) => {
    if (holdRelease) {
      return
    }
    return route.fulfill({ status: 404 })
  })
  await page.goto('/play/game')
  await installSavedMatch(page)
  await page.goto('/play/limited')
  await submitLimitedDeck(page, 'draft', 'QuickDraft_FDN_20260223')
  holdRelease = true
  const offer = page.getByRole('dialog', { name: 'Game in progress' })
  await offer.getByRole('button', { name: 'Resume', exact: true }).click()
  await expect(page).toHaveURL(/\/match\/constructed$/)
  await page.goBack()
  const pool = page.getByRole('group', { name: 'QuickDraft_FDN_20260223' })
  await expect(pool.getByRole('button', { name: 'Play', exact: true })).toBeEnabled()
  await expect(page).toHaveURL(/\/play\/limited$/)
  const saved = await page.evaluate(async () => {
    const storagePath = '/src/engine/runtime/saved-match.ts'
    const { savedMatches } = await import(storagePath)
    return (await savedMatches.load())?.attemptId
  })
  expect(saved).toBe('saved-fixture')
})

test('editing a sealed pool replaces the queued launch with the edited deck', async ({ page }) => {
  let holdRelease = false
  await page.route('**/browser-engine/release.json', (route) => {
    if (holdRelease) {
      return
    }
    return route.fulfill({ status: 404 })
  })
  await page.goto('/play/game')
  await installSavedMatch(page)
  await page.goto('/play/limited?mode=sealed')
  const event = 'Sealed_FDN_20260307'
  await submitLimitedDeck(page, 'sealed', event)
  const offer = page.getByRole('dialog', { name: 'Game in progress' })
  await expect(offer).toBeVisible()
  await page.getByRole('group', { name: event }).getByRole('button', { name: 'Edit' }).click()
  await button(page, 'Add Plains').click()
  await button(page, 'Play').click()
  holdRelease = true
  await offer.getByRole('button', { name: 'Let it go', exact: true }).click()
  await expect(page).toHaveURL(/\/match\/sealed$/)
  const config = await page.evaluate(() =>
    JSON.parse(sessionStorage.getItem('forge:gre:lastMatchConfig') ?? 'null'),
  )
  expect(config.seat1Deck).toBe('[Deck]\n41 Plains')
})

for (const choice of ['Resume', 'Let it go'] as const) {
  test(`a published puzzle waits for the saved-game choice: ${choice}`, async ({ page }) => {
    await page.route('**/browser-engine/release.json', () => {})
    await page.goto('/play/game')
    await installSavedMatch(page)
    await page.goto('/challenge/growth-curve-v1')
    const offer = page.getByRole('dialog', { name: 'Game in progress' })
    await expect(offer.getByRole('button', { name: 'Resume', exact: true })).toBeVisible()
    const matchConfig = () =>
      page.evaluate(() => sessionStorage.getItem('forge:gre:lastMatchConfig'))
    expect(await matchConfig()).toBeNull()
    await offer.getByRole('button', { name: choice, exact: true }).click()
    if (choice === 'Resume') {
      await expect(page).toHaveURL(/\/match\/constructed$/)
      expect(await matchConfig()).toContain('browser-saved-fixture')
    } else {
      await expect(offer).toBeHidden()
      await expect.poll(matchConfig).toContain('growth-curve-v1')
    }
  })
}

test('Play Again exposes the saved-game choice above the finished game', async ({ page }) => {
  await page.route('**/browser-engine/release.json', () => {})
  await page.goto('/play/game')
  await page.evaluate(
    async (gameInfo) => {
      const sessionPath = '/src/engine/runtime/gre-session.ts'
      const storePath = '/src/engine/runtime/gre-store.ts'
      const { greSession } = await import(sessionPath)
      const { greStore } = await import(storePath)
      greSession.connectBrowser = async () => 'browser-result'
      greSession.startBrowser({ gameType: 'constructed' })
      greStore.applyGsmPayload({
        gameStateMessage: { type: 1, gameStateId: 1, gameInfo },
      })
      greStore.publish()
    },
    { stage: GameStage.GameOver, results: [{ scope: MatchScope.Match, result: ResultType.Draw }] },
  )
  const playAgain = button(page, 'Play Again')
  await expect(playAgain).toBeVisible()
  await installSavedMatch(page)
  await playAgain.click()
  const offer = page.getByRole('dialog', { name: 'Game in progress' })
  const discard = offer.getByRole('button', { name: 'Let it go', exact: true })
  await expect(discard).toBeVisible()
  // A visible element behind the native result modal still can't be clicked.
  await discard.click()
  await expect(offer).toBeHidden()
  await expect(playAgain).toBeHidden()
})

test('a saved match the player lets go is not offered again', async ({ page }) => {
  await page.route('**/browser-engine/release.json', (route) => route.fulfill({ status: 404 }))
  await page.goto('/play/game')
  await expect(button(page, 'Start game')).toBeVisible()
  await installSavedMatch(page)
  // Home opens Play for a returning player, and Play still offers the game.
  await page.evaluate(() => localStorage.setItem('forge:played', 'true'))
  await page.goto('/')
  await expect(page).toHaveURL(/\/play\/game$/)
  const offer = page.getByRole('dialog', { name: 'Game in progress' })
  await expect(offer).toContainText('Turn 3')
  // The notice stays up without taking Escape from an open deck.
  await button(page, 'Constructed').click()
  await button(page, 'View deck: Your deck').click()
  // With no release there are no card details: the screen says so and still leads back.
  await expect(page.getByRole('alert').filter({ hasText: 'Could not load cards.' })).toBeVisible()
  await expect(button(page, '← Play')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(button(page, '← Play')).toHaveCount(0)
  await offer.getByRole('button', { name: 'Let it go', exact: true }).click()
  await expect(offer).toBeHidden()
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          new Promise((resolve) => {
            const open = indexedDB.open('forge-saved-match', 1)
            open.onsuccess = () => {
              const read = open.result.transaction('meta').objectStore('meta').get('current')
              read.onsuccess = () => {
                open.result.close()
                resolve(read.result)
              }
            }
          }),
      ),
    )
    .toBeUndefined()
  await page.reload()
  await expect(button(page, 'Start game')).toBeVisible()
  await expect(offer).toBeHidden()
})

test('a saved game can be checked again after a storage read failure', async ({
  page,
}, testInfo) => {
  await page.goto('/play/game')
  await installSavedMatch(page)
  await page.addInitScript(() => {
    const open = IDBFactory.prototype.open
    IDBFactory.prototype.open = function (name, version) {
      if (name === 'forge-saved-match' && sessionStorage.getItem('reject-saved-game-read')) {
        throw new DOMException('Storage is temporarily unavailable', 'UnknownError')
      }
      return open.call(this, name, version)
    }
  })
  await page.evaluate(() => sessionStorage.setItem('reject-saved-game-read', 'yes'))
  await page.reload({ waitUntil: 'domcontentloaded' })
  await expect(button(page, 'Start game')).toBeVisible()
  await expect(page.getByText('Couldn’t read your saved game.')).toHaveCount(0)
  const { revision } = (await (await page.request.get('/version.json')).json()) as {
    revision: string
  }
  await page.evaluate((pageRelease) => {
    localStorage.setItem(
      'forge:gre:lastResumeFailure',
      JSON.stringify({
        attemptId: 'saved-fixture',
        page: pageRelease,
        status: 'retry',
      }),
    )
  }, revision)
  await page.reload({ waitUntil: 'domcontentloaded' })
  const notice = page.getByRole('status').filter({ hasText: 'Couldn’t read your saved game.' })
  await expect(notice).toBeVisible()
  await page.screenshot({ path: testInfo.outputPath('saved-game-read-error.png') })
  await page.evaluate(() => sessionStorage.removeItem('reject-saved-game-read'))
  await notice.getByRole('button', { name: 'Try again' }).click()
  await expect(page.getByRole('dialog', { name: 'Game in progress' })).toContainText(
    'Your save is still here.',
  )
})

test('a saved game with an unavailable engine check can recheck without entering a match', async ({
  page,
}, testInfo) => {
  const manifest = '**/browser-engine/release.json'
  await page.route(manifest, (route) => route.fulfill({ status: 503 }))
  await page.goto('/play/game')
  await installSavedMatch(page)
  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open('forge-saved-match')
      open.onsuccess = () => resolve(open.result)
      open.onerror = () => reject(open.error)
    })
    const tx = db.transaction('meta', 'readwrite')
    tx.objectStore('meta').put('saved-fixture', 'cross-build')
    await new Promise((resolve) => (tx.oncomplete = resolve))
    db.close()
  })
  await page.reload({ waitUntil: 'domcontentloaded' })
  const offer = page.getByRole('dialog', { name: 'Game in progress' })
  await expect(offer).toContainText('Couldn’t check your saved game.')
  await page.screenshot({ path: testInfo.outputPath('saved-game-check-unavailable.png') })
  await page.unroute(manifest)
  await page.route(manifest, (route) =>
    route.fulfill({
      json: { schemaVersion: 2, releaseId: 'b'.repeat(64), startupAssets: [], assets: [] },
    }),
  )
  await offer.getByRole('button', { name: 'Try again' }).click()
  await expect(offer).toContainText('This version can’t open your saved game.')
  await expect(page).toHaveURL(/\/play\/game$/)
})

test('returning to a puzzle resume entry does not start a fresh puzzle', async ({ page }) => {
  const manifest = '**/browser-engine/release.json'
  await page.route(manifest, () => {})
  await page.goto('/play/game')
  await page.evaluate(() => {
    history.pushState({ resumePuzzle: true }, '', '/challenge/growth-curve-v1')
    window.dispatchEvent(new PopStateEvent('popstate'))
  })
  await expect(page).toHaveURL(/\/play\/game$/)
  await page.goto('/challenge/growth-curve-v1', { waitUntil: 'domcontentloaded' })
  await expect(page.getByRole('progressbar', { name: 'Opening puzzle' })).toBeVisible()
})

test('the signed-in lobby opens the blog without leaving Play', async ({ page, context }) => {
  await page.route('**/api/auth/me', (route) =>
    route.fulfill({ json: { playerId: 'lobby-player', guest: false } }),
  )
  await page.route('**/api/decks?*', (route) => route.fulfill({ json: [] }))
  const blog = 'https://forgeweb.app/blog/'
  await context.route(blog, (route) => route.fulfill({ contentType: 'text/html', body: 'Blog' }))
  await page.goto('/play/game')
  await expect(button(page, 'Account')).toBeVisible()
  await button(page, 'More').click()
  const link = page.getByRole('link', { name: 'Blog', exact: true })
  await expect(link).toHaveAttribute('href', blog)
  const opened = page.waitForEvent('popup')
  await link.click()
  await expect(await opened).toHaveURL(blog)
  await expect(page).toHaveURL(/\/play\/game$/)
  await expect(link).not.toBeVisible()
})

test('home and Play lead to a private table when friends can play', async ({ page }) => {
  const setup = page.getByRole('heading', { name: 'Open a private table' })
  await page.goto('/')
  await page
    .getByRole('banner')
    .getByRole('link', { name: 'Play with a friend', exact: true })
    .click()
  await expect(setup).toBeVisible()
  const navigation = page.getByRole('navigation', { name: 'Main navigation' })
  await expect(navigation.getByRole('link', { name: 'Play with a friend' })).toHaveAttribute(
    'aria-current',
    'page',
  )
  await expect(page.getByRole('banner').getByRole('link', { name: 'Sign in' })).toBeVisible()
  await navigation.getByRole('link', { name: 'Decks' }).click()
  await expect(page).toHaveURL(/\/decks$/)
  await navigation.getByRole('link', { name: 'Play', exact: true }).click()
  await expect(page).toHaveURL(/\/play\/game$/)
  await navigation.getByRole('link', { name: 'Play with a friend' }).click()
  await expect(setup).toBeVisible()
})

test.describe('on a phone', () => {
  // The touch screen makes the pointer coarse, as phone rules in the styles expect.
  test.use({
    userAgent: 'iPhone',
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  })

  test('landscape navigation opens a friends page that scrolls to the table form', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 852, height: 392 })
    await page.goto('/play/game')
    const nav = page.getByRole('navigation', { name: 'Main navigation' })
    await button(page, 'More').tap()
    const more = page.getByRole('dialog', { name: 'More' })
    await expect(more.getByRole('link', { name: 'Draft' })).toBeVisible()
    await expect(more.getByRole('link', { name: 'Play with a friend' })).toHaveCount(0)
    await button(page, 'More').tap()
    await nav.getByRole('link', { name: 'Play with a friend' }).tap()
    await expect(page).toHaveURL(/\/play\/friends$/)
    await expect(nav.getByRole('link', { name: 'Play with a friend' })).toHaveAttribute(
      'aria-current',
      'page',
    )
    const submit = button(page, 'Open table')
    await expect(submit).not.toBeInViewport()
    await page.mouse.move(426, 240)
    await page.mouse.wheel(0, 700)
    await expect(submit).toBeInViewport({ ratio: 1 })
  })

  test('the loading mat reaches the landscape viewport edges', async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'Uses Chromium device safe-area emulation')
    await page.setViewportSize({ width: 852, height: 392 })
    const session = await page.context().newCDPSession(page)
    await session.send('Emulation.setSafeAreaInsetsOverride', {
      insets: { left: 62, right: 62, bottom: 20 },
    })
    await page.route('**/browser-engine/release.json', () => {})
    await page.goto('/play/game')
    await button(page, 'Start game').tap()
    await expect(page.getByRole('progressbar', { name: 'Starting game' })).toBeVisible()
    const mat = (await page.locator('.tabletop-surface').boundingBox())!
    expect(mat.x).toBe(0)
    expect(mat.width).toBe(852)
    await button(page, 'Cancel').tap()
    await expect(page).toHaveURL(/\/play\/game$/)
  })

  for (const [invite, socketPath] of [
    ['/play/table#', '/api/friends/socket/table/'],
    ['/play/table?pod#', '/api/friends/socket/pod/'],
  ] as const) {
    test(`an invite to ${invite} asks for a seat`, async ({ page }) => {
      const asked = page.waitForEvent('websocket', (socket) =>
        new URL(socket.url()).pathname.startsWith(socketPath),
      )
      await page.goto(invite + 'a'.repeat(32))
      expect(new URL((await asked).url()).searchParams.get('device')).toBe('phone')
    })
  }

  test('four-player Commander can start', async ({ page }) => {
    await page.goto('/play/game')
    await page.getByRole('button', { name: 'Four players' }).click()
    await expect(page.getByText('improving the four-player board')).toBeVisible()
    // Ready to press, without dealing a game.
    await page.getByRole('button', { name: 'Start game' }).click({ trial: true })
  })

  test('hosting comes with a warning', async ({ page }) => {
    await page.goto('/play/friends')
    await expect(page.getByText('hosting on a phone or tablet')).toBeInViewport({ ratio: 1 })
  })
})

test.describe('iPhone Home Screen', () => {
  test.use({
    userAgent:
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 Version/18.6 Mobile/15E148 Safari/604.1',
    viewport: { width: 375, height: 812 },
    hasTouch: true,
  })

  test('the guide opens from More and closes back to setup', async ({ page }) => {
    await page.goto('/play/game')
    await button(page, 'More').click()
    await button(page, 'Install Forge').click()
    const guide = page.getByRole('dialog', { name: 'Install Forge' })
    await expect(guide).toContainText('Add to Home Screen')
    await guide.getByRole('button', { name: 'Close' }).click()
    await expect(guide).toBeHidden()
    await expect(button(page, 'More')).toBeFocused()
  })

  test('the one-time suggestion waits for the save check and opens the Safari guide', async ({
    page,
  }) => {
    await page.goto('/puzzles')
    await page.evaluate(() => sessionStorage.setItem('forge:install-pending', 'true'))
    await page.reload()
    const panel = page.getByRole('region', { name: 'Install Forge' })
    await expect(panel).toBeVisible()
    const box = await panel.boundingBox()
    expect(box!.y + box!.height).toBeCloseTo(800, 0)
    await button(page, 'Show me how').click()
    await expect(page.getByRole('dialog', { name: 'Install Forge' })).toBeVisible()
    await button(page, 'Close').click()
    // The dialog returns focus to the first tabbable control in the main region.
    await expect(page.getByRole('link', { name: 'Play daily puzzle' })).toBeFocused()
    await page.reload()
    await expect(button(page, 'More')).toBeVisible()
    await expect(panel).toHaveCount(0)
    expect(await page.evaluate(() => sessionStorage.getItem('forge:install-pending'))).toBeNull()
  })

  test('a saved game takes priority over installation', async ({ page }) => {
    await page.goto('/play/game')
    await installSavedMatch(page)
    await page.evaluate(() => sessionStorage.setItem('forge:install-pending', 'true'))
    await page.reload()
    await expect(button(page, 'Resume')).toBeVisible()
    await expect(button(page, 'Show me how')).toHaveCount(0)
    expect(await page.evaluate(() => localStorage.getItem('forge:install-guide-seen'))).toBeNull()
  })

  test('a fresh standalone launch opens Play and offers the saved deck above two touch targets', async ({
    page,
  }) => {
    await page.addInitScript(() => Object.defineProperty(navigator, 'standalone', { value: true }))
    await page.goto('/')
    await expect(page).toHaveURL(/\/play\/game$/)
    await button(page, 'More').click()
    await expect(button(page, 'Install Forge')).toHaveCount(0)
    await page.keyboard.press('Escape')
    await installSavedMatch(page)
    await page.reload()
    const offer = page.getByRole('dialog', { name: 'Game in progress' })
    await expect(offer).toContainText('Red Burn')
    await expect(offer).toContainText('Constructed · Turn 3')
    const buttons = offer.getByRole('button')
    await expect(buttons).toHaveCount(2)
    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 700 })
      const boxes = await buttons.evaluateAll((items) =>
        items.map((item) => item.getBoundingClientRect().toJSON()),
      )
      expect(boxes[0].y).toEqual(boxes[1].y)
      expect(boxes[0].height).toBeGreaterThanOrEqual(44)
      expect(boxes[1].right).toBeLessThan(width)
      expect(boxes[0].left).toBeGreaterThan(0)
    }
    await page.setViewportSize({ width: 874, height: 402 })
    const start = button(page, 'Start game')
    await start.tap({ trial: true })
    const box = (await start.boundingBox())!
    expect((await offer.boundingBox())!.y).toBeGreaterThanOrEqual(box.y + box.height)
  })
})
