// Manual proof of match copies, which are off by default. Every resume here must reach the same
// decision, from a copy of the engine or, when that is in doubt, from the inputs as without one.
import { readdirSync, readFileSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'
import { hideCardArt } from '../support/card-art'
import { answerOne, horizon, pinSeed, playOne, startGame, state } from '../support/engine-match'
import { ENGINE_WORKER } from '../support/engine-worker'
import { signIn } from '../support/sign-in'

type Command = { type: string; worker: number }

/** What this page asked of its engine workers, in order. */
const commands = (page: Page) =>
  page.evaluate(() => (window as unknown as { engineCommands: Command[] }).engineCommands)

async function watchEngine(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem('forge.gate.match_copies', 'on')
    const seen: Command[] = []
    const workers: Worker[] = []
    Object.assign(window, { engineCommands: seen })
    const post = Worker.prototype.postMessage
    Worker.prototype.postMessage = function (this: Worker, ...args: unknown[]) {
      const type = (args[0] as { type?: string } | null)?.type
      if (type) {
        if (!workers.includes(this)) {
          workers.push(this)
        }
        seen.push({ type, worker: workers.indexOf(this) })
      }
      return (post as (...args: unknown[]) => void).apply(this, args)
    } as typeof post
  })
}

/** A page with copies on and the same game every time. A killed page keeps its tab's session storage. */
async function preparePage(page: Page, session = '') {
  await hideCardArt(page)
  await pinSeed(page, 42)
  await watchEngine(page)
  await page.addInitScript((saved) => {
    if (saved && !sessionStorage.length) {
      for (const [key, value] of Object.entries(JSON.parse(saved) as Record<string, string>)) {
        sessionStorage.setItem(key, value)
      }
    }
  }, session)
}

const chromium = (page: Page) => page.context().browser()!.browserType().name() === 'chromium'

/** The page processes of this test's own browser: only Linux lists them here. */
function pageProcesses() {
  const read = (pid: string, file: string) => {
    try {
      return readFileSync(`/proc/${pid}/${file}`, 'utf8')
    } catch {
      return ''
    }
  }
  const ours = (pid: string): boolean =>
    pid === String(process.pid) ||
    (Number(pid) > 1 && ours(/^PPid:\s*(\d+)/m.exec(read(pid, 'status'))?.[1] ?? ''))
  return readdirSync('/proc').filter(
    (pid) =>
      /--type=renderer|WebProcess|-contentproc.*\btab\b/.test(read(pid, 'cmdline')) && ours(pid),
  )
}

/** Kills the process that runs the page, as a browser short of memory does, and opens its tab again. */
async function killPage(page: Page): Promise<Page> {
  const context = page.context()
  const url = page.url()
  const session = await page.evaluate(() => JSON.stringify({ ...sessionStorage }))
  const died = page.waitForEvent('crash', { timeout: 30_000 })
  if (process.platform === 'linux') {
    const pages = pageProcesses()
    expect(pages, 'page processes').not.toHaveLength(0)
    pages.forEach((pid) => process.kill(Number(pid), 'SIGKILL'))
  } else {
    const cdp = await context.newCDPSession(page)
    void cdp.send('Page.crash').catch(() => {})
  }
  await died
  const next = await context.newPage()
  await preparePage(next, session)
  await next.goto(url, { waitUntil: 'domcontentloaded' })
  return next
}

/** The stored copy's size and the inputs saved beside it; `damage` changes one byte of the image. */
function storedCopy(page: Page, damage = false) {
  return page.evaluate(
    (change) =>
      new Promise<{ key: string; bytes: number; stamp: number } | null>((resolve, reject) => {
        const open = indexedDB.open('forge-saved-match')
        open.onerror = () => reject(open.error)
        open.onsuccess = () => {
          const db = open.result
          const tx = db.transaction('meta', 'readwrite')
          const cursor = tx
            .objectStore('meta')
            .openCursor(IDBKeyRange.bound(['copy'], ['copy', []]))
          let found: { key: string; bytes: number; stamp: number } | null = null
          cursor.onsuccess = () => {
            const at = cursor.result
            if (!at) {
              return
            }
            const copy = at.value as { image: Uint8Array; tape: Uint8Array }
            if (change) {
              copy.image[copy.image.length >> 1]! ^= 1
              at.update(copy)
            }
            found = {
              key: String((at.key as string[])[1]),
              bytes: copy.image.length + copy.tape.length,
              stamp: copy.tape.length,
            }
          }
          tx.oncomplete = () => {
            db.close()
            resolve(found)
          }
          tx.onabort = () => reject(tx.error)
        }
      }),
    damage,
  )
}

async function newCopy(page: Page, last: { key: string; stamp: number } | null) {
  await expect
    .poll(
      async () => {
        const now = await storedCopy(page)
        return now !== null && (now.key !== last?.key || now.stamp !== last.stamp)
      },
      { timeout: 30_000 },
    )
    .toBe(true)
  return (await storedCopy(page))!
}

async function playToTurn(page: Page, turn: number) {
  for (let played = 0; played < 40; played++) {
    const now = await state(page)
    expect(now.gameOver).toBe(false)
    if (now.turn >= turn) {
      return
    }
    await playOne(page)
  }
  throw new Error(`The match did not reach turn ${turn}`)
}

async function backAt(page: Page, before: Awaited<ReturnType<typeof state>>) {
  await expect
    .poll(() => page.evaluate(() => window.__greState?.()?.positionKey), { timeout: 240_000 })
    .toBe(before.positionKey)
  await horizon(page)
  expect(await state(page)).toMatchObject({
    matchId: before.matchId,
    turn: before.turn,
    life: before.life,
    counts: before.counts,
    hand: before.hand,
    board: before.board,
    stack: before.stack,
    prompt: before.prompt && { kind: before.prompt.kind, message: before.prompt.message },
    actions: before.actions,
    gameOver: false,
  })
}

const count = (sent: Command[], type: string) =>
  sent.filter((command) => command.type === type).length

/** Leaves the page, comes back to the same board, and shows that the match went on from its copy. */
async function backFromCopy(page: Page, how: 'reload' | 'killed page', game: string) {
  const before = await state(page)
  const began = Date.now()
  let next = page
  if (how === 'reload') {
    await page.reload({ waitUntil: 'domcontentloaded' })
  } else {
    next = await killPage(page)
  }
  await backAt(next, before)
  const sent = await commands(next)
  const { you } = before.counts
  console.log(
    `${game}, ${how}: turn ${before.turn}, ${you.sideboard} cards in the sideboard, ` +
      `${count(sent, 'load-image')} copies loaded, ${count(sent, 'start')} matches started, ` +
      `${count(sent, 'send')} inputs sent, same board after ${Date.now() - began} ms`,
  )
  expect(count(sent, 'load-image')).toBe(1)
  expect(count(sent, 'start')).toBe(0)
  return next
}

test('a match goes on from a copy of its engine, and from its inputs when the copy is damaged', async ({
  page,
}, info) => {
  test.setTimeout(900_000)
  await preparePage(page)
  await signIn(page, 'match-copy')
  await startGame(page, { format: 'Constructed', seed: 42 }, '')
  const keep = page.getByRole('button', { name: 'Keep hand', exact: true })
  if (await keep.isVisible()) {
    await keep.click()
    await horizon(page)
  }
  await playToTurn(page, 3)
  let copy = await newCopy(page, null)
  await playToTurn(page, 4)
  copy = await newCopy(page, copy)
  await playOne(page)
  const played = count(await commands(page), 'send')

  // A reload: the new page's engine never starts the match nor sees what the copy holds.
  await backFromCopy(page, 'reload', 'duel')
  let sent = await commands(page)
  expect(count(sent, 'send')).toBeLessThan(played)
  await page.screenshot({ path: info.outputPath('from-the-copy.png') })

  // It plays on, is copied again, and goes on once more.
  copy = await newCopy(page, copy)
  const turn = (await state(page)).turn
  await playToTurn(page, turn + 1)
  copy = await newCopy(page, copy)
  await backFromCopy(page, 'reload', 'duel')

  // The worker dies under an answer: its replacement goes on from the copy, and takes the answer.
  copy = await newCopy(page, copy)
  let before = await state(page)
  const worker = page.workers().find((candidate) => ENGINE_WORKER.test(candidate.url()))!
  await worker.evaluate(() => {
    const fail = (event: MessageEvent) => {
      if (event.data.type === 'send') {
        self.removeEventListener('message', fail)
        setTimeout(() => {
          throw new Error('Copy check: engine worker killed')
        }, 0)
      }
    }
    self.addEventListener('message', fail)
  })
  const stopped = new AbortController()
  await Promise.all([
    answerOne(page, stopped.signal),
    expect
      .poll(async () => (await state(page)).positionKey, { timeout: 240_000 })
      .not.toBe(before.positionKey)
      .finally(() => stopped.abort()),
  ])
  await horizon(page)
  sent = await commands(page)
  expect(sent.filter(({ type, worker }) => type === 'load-image' && worker > 0)).toHaveLength(1)
  expect(count(sent, 'start')).toBe(0)
  await playOne(page)

  // One changed byte: the copy is not used, and the inputs bring the same match back.
  await newCopy(page, copy)
  before = await state(page)
  await storedCopy(page, true)
  const began = Date.now()
  await page.reload({ waitUntil: 'domcontentloaded' })
  await backAt(page, before)
  console.log(`duel, damaged copy: same board from the inputs after ${Date.now() - began} ms`)
  sent = await commands(page)
  expect(count(sent, 'load-image')).toBe(0)
  expect(count(sent, 'start')).toBe(1)
  await playOne(page)
  expect((await state(page)).diagnostics.errorCount).toBe(0)
})

/** Drafts, lets the page build the deck, and starts the first game: the other picks are its sideboard. */
async function startDraftGame(page: Page) {
  const press = (name: string) =>
    page.getByRole('button', { name, exact: true }).click({ timeout: 120_000 })
  await page.goto('/play/limited?mode=draft')
  await press('Change set')
  await page.getByRole('textbox', { name: 'Search sets' }).fill('FDN')
  await page.getByRole('button', { name: /FDN.*Foundations/ }).click()
  await press('Start Draft')
  await press('Auto-pick draft')
  await press('Auto-build')
  const deck = page.getByRole('region', { name: 'Draft deck', exact: true })
  await expect(deck.getByText('40 cards', { exact: true })).toBeVisible()
  await deck.getByRole('button', { name: 'Play', exact: true }).click()
  await page.getByRole('button', { name: 'Keep hand', exact: true }).waitFor({ timeout: 120_000 })
  await horizon(page)
}

for (const game of ['duel', 'draft'] as const) {
  test(`a ${game} goes on from its copy after a reload and after its page was killed`, async ({
    page,
  }, info) => {
    test.setTimeout(900_000)
    await preparePage(page)
    await signIn(page, 'match-copy')
    if (game === 'duel') {
      await startGame(page, { format: 'Constructed', seed: 42 }, '')
    } else {
      await startDraftGame(page)
    }
    await playToTurn(page, 3)
    let copy = await newCopy(page, null)
    if (game === 'draft') {
      expect((await state(page)).counts.you.sideboard).toBeGreaterThan(0)
    }
    for (const how of ['reload', 'killed page'] as const) {
      if (how === 'killed page' && process.platform !== 'linux' && !chromium(page)) {
        console.log(
          `${game}, killed page: not run, this browser's page can be killed only on Linux`,
        )
        continue
      }
      await playOne(page)
      page = await backFromCopy(page, how, game)
      await playToTurn(page, (await state(page)).turn + 1)
      copy = await newCopy(page, copy)
    }
    await page.screenshot({ path: info.outputPath(`${game}.png`) })
    expect((await state(page)).diagnostics.errorCount).toBe(0)
  })
}
