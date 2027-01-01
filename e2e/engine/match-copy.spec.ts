// Manual proof of match copies, which are off by default. Every resume here must reach the same
// decision, from a copy of the engine or, when that is in doubt, from the inputs as without one.
import { readdirSync, readFileSync } from 'node:fs'
import { chromium as chrome, expect, test, webkit, type Page } from '@playwright/test'
import { hideCardArt } from '../support/card-art'
import { answerOne, horizon, pinSeed, playOne, startGame, state } from '../support/engine-match'
import { ENGINE_WORKER } from '../support/engine-worker'
import { signIn } from '../support/sign-in'

/** `ms`: until the worker answered; `bytes`: of the image it was given. */
type Command = { type: string; worker: number; id?: number; ms?: number; bytes?: number }

/** What this page asked of its engine workers, in order. */
const commands = (page: Page) =>
  page.evaluate(() => (window as unknown as { engineCommands: Command[] }).engineCommands)

async function watchEngine(page: Page, slowFirstCopy = false) {
  await page.addInitScript((slowFirst) => {
    localStorage.setItem('forge.gate.match_copies_3', 'on')
    const seen: Command[] = []
    const workers: Worker[] = []
    Object.assign(window, { engineCommands: seen })
    const post = Worker.prototype.postMessage
    let forceSlow = slowFirst
    const clock = performance.now.bind(performance)
    Worker.prototype.postMessage = function (this: Worker, ...args: unknown[]) {
      const { type, id, image } = (args[0] ?? {}) as {
        type?: string
        id?: number
        image?: Uint8Array
      }
      if (type) {
        if (!workers.includes(this)) {
          workers.push(this)
        }
        const command: Command = { type, worker: workers.indexOf(this) }
        seen.push(command)
        if (type === 'save-image' || type === 'load-image') {
          const began = performance.now()
          if (type === 'save-image' && forceSlow) {
            forceSlow = false
            // Cross the cutoff deterministically, without blocking play or the worker.
            performance.now = () => clock() + 3_100
          }
          command.bytes = image?.byteLength
          const answered = ({ data }: MessageEvent) => {
            if (data?.event === 'reply' && data.data.id === id) {
              command.ms = Math.round(performance.now() - began)
              this.removeEventListener('message', answered)
            }
          }
          this.addEventListener('message', answered)
        }
      }
      return (post as (...args: unknown[]) => void).apply(this, args)
    } as typeof post
  }, slowFirstCopy)
}

/** A page with copies on and the same game every time. A killed page keeps its tab's session storage. */
async function preparePage(page: Page, session = '', slowFirstCopy = false) {
  await hideCardArt(page)
  await pinSeed(page, 42)
  await watchEngine(page, slowFirstCopy)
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

/** Everything a match saved, with no copy half made. Bytes travel as text between the browsers. */
async function savedMatch(page: Page) {
  const read = () =>
    page.evaluate(async () => {
      const open = indexedDB.open('forge-saved-match')
      await new Promise((resolve) => (open.onsuccess = resolve))
      const db = open.result
      const stores: Record<string, [IDBValidKey, unknown][]> = {}
      const text = (bytes: Uint8Array) => {
        let out = ''
        for (let at = 0; at < bytes.length; at += 32768) {
          out += String.fromCharCode(...bytes.subarray(at, at + 32768))
        }
        return { base64: btoa(out) }
      }
      const pack = (value: unknown): unknown =>
        value instanceof Uint8Array
          ? text(value)
          : Array.isArray(value)
            ? value.map(pack)
            : value && typeof value === 'object'
              ? Object.fromEntries(Object.entries(value).map(([key, item]) => [key, pack(item)]))
              : value
      const tx = db.transaction([...db.objectStoreNames])
      for (const name of db.objectStoreNames) {
        stores[name] = []
        const cursor = tx.objectStore(name).openCursor()
        cursor.onsuccess = () => {
          if (cursor.result) {
            stores[name]!.push([cursor.result.key, pack(cursor.result.value)])
            cursor.result.continue()
          }
        }
      }
      await new Promise((resolve) => (tx.oncomplete = resolve))
      db.close()
      return {
        stores: JSON.stringify(stores),
        session: JSON.stringify({ ...sessionStorage }),
        copying: localStorage.getItem('forge:gre:copying:solo'),
      }
    })
  let saved = await read()
  await expect.poll(async () => (saved = await read()).copying, { timeout: 30_000 }).toBeNull()
  return saved
}

/** Puts a saved match into this browser before the app opens. */
async function restoreSave(page: Page, stores: string) {
  await page.route('**/empty-page', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<title>Empty</title>' }),
  )
  await page.goto('/empty-page')
  await page.evaluate(async (packed) => {
    const all = JSON.parse(packed, (_, value) =>
      typeof value?.base64 === 'string'
        ? Uint8Array.from(atob(value.base64), (char) => char.charCodeAt(0))
        : value,
    ) as Record<string, [IDBValidKey, unknown][]>
    const open = indexedDB.open('forge-saved-match', 1)
    open.onupgradeneeded = () =>
      Object.keys(all).forEach((name) => open.result.createObjectStore(name))
    await new Promise((resolve, reject) => {
      open.onsuccess = resolve
      open.onerror = () => reject(open.error)
    })
    const tx = open.result.transaction(Object.keys(all), 'readwrite')
    for (const [name, entries] of Object.entries(all)) {
      entries.forEach(([key, value]) => tx.objectStore(name).put(value, key))
    }
    await new Promise((resolve, reject) => {
      tx.oncomplete = resolve
      tx.onabort = () => reject(tx.error)
    })
    open.result.close()
  }, stores)
}

async function newCopy(page: Page, last: { key: string; stamp: number } | null) {
  try {
    await expect
      .poll(
        async () => {
          const now = await storedCopy(page)
          return now !== null && (now.key !== last?.key || now.stamp !== last.stamp)
        },
        { timeout: 30_000 },
      )
      .toBe(true)
  } catch (error) {
    // A copy slower than three seconds is the last of its game: say so, if that is why.
    const copying = await page.evaluate(() => localStorage.getItem('forge:gre:copying:solo'))
    const made = (await commands(page)).filter(({ type }) => type === 'save-image')
    console.log(
      `no new copy: marked "${copying}", this page's copies took ${made.map(({ ms }) => ms ?? '?').join(', ')} ms`,
    )
    throw error
  }
  return (await storedCopy(page))!
}

/** Returns whether it got there: with `mayEnd`, the game may end first, after at least one answer. */
async function playToTurn(page: Page, turn: number, mayEnd = false) {
  for (let played = 0; played < 40; played++) {
    const now = await state(page)
    if (now.gameOver && mayEnd && played > 0) {
      return false
    }
    expect(now.gameOver).toBe(false)
    if (now.turn >= turn) {
      return true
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

test('the last slow copy returns to the same decision twice, with moves after the copy', async ({
  page,
}) => {
  test.setTimeout(240_000)
  await preparePage(page, '', true)
  await signIn(page, 'match-copy')
  await startGame(page, { format: 'Constructed', seed: 42 }, '')
  await newCopy(page, null)
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem('forge:gre:copying:solo')))
    .toMatch(/^slow stats-/)
  await playToTurn(page, 3)
  expect(count(await commands(page), 'save-image')).toBe(1)
  await backFromCopy(page, 'reload', 'slow copy')
  await playToTurn(page, 4)
  expect(count(await commands(page), 'save-image')).toBe(0)
  await backFromCopy(page, 'reload', 'slow copy again')
  await playToTurn(page, 5)
  expect(count(await commands(page), 'save-image')).toBe(0)
})

/** Opens or drafts a pool, builds a deck, and starts a game: the other cards are its sideboard. */
async function startLimitedGame(page: Page, mode: 'draft' | 'sealed') {
  const press = (name: string) =>
    page.getByRole('button', { name, exact: true }).click({ timeout: 120_000 })
  await page.goto(`/play/limited?mode=${mode}`)
  await press('Change set')
  await page.getByRole('textbox', { name: 'Search sets' }).fill('FDN')
  await page.getByRole('button', { name: /FDN.*Foundations/ }).click()
  const name = mode === 'draft' ? 'Draft deck' : 'Sealed deck'
  const deck = page.getByRole('region', { name, exact: true })
  if (mode === 'draft') {
    await press('Start Draft')
    await press('Auto-pick draft')
    await press('Auto-build')
  } else {
    await press('Open Packs')
    // Only a draft has a suggested deck: take green cards, and let the page add the lands.
    await press('Green')
    for (let count = 1; count <= 10; count++) {
      await deck
        .getByRole('button', { name: /^Add (?!Plains|Island|Swamp|Mountain|Forest)/ })
        .first()
        .click()
      await expect(deck.getByText(`${count}/40`, { exact: true })).toBeVisible()
    }
    await press('Green')
    await deck.getByRole('button', { name: /^Fill with lands/ }).click()
  }
  await expect(deck.getByText('40 cards', { exact: true })).toBeVisible()
  await deck.getByRole('button', { name: 'Play', exact: true }).click()
  await page.getByRole('button', { name: 'Keep hand', exact: true }).waitFor({ timeout: 120_000 })
  await horizon(page)
}

for (const game of ['duel', 'draft', 'sealed', '2 vs 2'] as const) {
  test(`${game}: a game goes on from its copy after a reload and after its page was killed`, async ({
    page,
  }, info) => {
    test.setTimeout(900_000)
    await preparePage(page)
    await signIn(page, 'match-copy')
    if (game === 'duel') {
      await startGame(page, { format: 'Constructed', seed: 42 }, '')
    } else if (game === '2 vs 2') {
      await startGame(page, { format: 'Commander', seed: 42, teams: true }, '')
      const config = await page.evaluate(() => sessionStorage.getItem('forge:gre:lastMatchConfig'))
      expect(JSON.parse(config!)).toMatchObject({ twoHeadedGiant: true })
    } else {
      await startLimitedGame(page, game)
    }
    await playToTurn(page, 3)
    let copy = await newCopy(page, null)
    if (game === 'draft' || game === 'sealed') {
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
      const back = (await state(page)).turn
      // Nothing comes after the last return, and a drafted deck may lose at any turn.
      if (!(await playToTurn(page, back + 1, how === 'killed page'))) {
        console.log(`${game}, ${how}: played on from turn ${back} to the end of the game`)
        break
      }
      copy = await newCopy(page, copy)
    }
    await page.screenshot({ path: info.outputPath(`${game}.png`) })
    expect((await state(page)).diagnostics.errorCount).toBe(0)
  })
}

// The save of one browser, opened in the others: nothing in a copy may depend on who made it.
test('a match goes on in another browser from the copy this one made', async ({ page }, info) => {
  test.setTimeout(900_000)
  await preparePage(page)
  await signIn(page, 'match-copy')
  await startGame(page, { format: 'Constructed', seed: 42 }, '')
  await playToTurn(page, 5)
  const copy = await newCopy(page, null)
  await playOne(page)
  const saved = await savedMatch(page)
  const before = await state(page)
  const maker = page.context().browser()!.browserType().name()
  const made = (await commands(page)).filter(({ type, ms }) => type === 'save-image' && ms)
  console.log(
    `${maker}: ${made.length} copies made in ${made.map(({ ms }) => ms).join(', ')} ms, ` +
      `${(copy.bytes / 1e6).toFixed(1)} MB stored`,
  )
  const storageState = await page.context().storageState()
  for (const other of [chrome, webkit].filter((type) => type.name() !== maker)) {
    await test.step(other.name(), async () => {
      const browser = await other.launch({
        channel: other === chrome ? 'chromium' : undefined,
        args: [],
      })
      try {
        const next = await (await browser.newContext({ storageState })).newPage()
        await preparePage(next, saved.session)
        await restoreSave(next, saved.stores)
        const began = Date.now()
        await next.goto(page.url(), { waitUntil: 'domcontentloaded' })
        await backAt(next, before)
        const sent = await commands(next)
        const load = sent.find(({ type }) => type === 'load-image')
        console.log(
          `${maker} to ${other.name()}: turn ${before.turn}, ${count(sent, 'load-image')} copies loaded ` +
            `(${((load?.bytes ?? 0) / 1e6).toFixed(1)} MB in ${load?.ms} ms), ${count(sent, 'start')} matches started, ` +
            `${count(sent, 'send')} inputs sent, same board after ${Date.now() - began} ms`,
        )
        expect(count(sent, 'load-image')).toBe(1)
        expect(count(sent, 'start')).toBe(0)
        // The engine plays on here, and is copied again.
        await playToTurn(next, before.turn + 1)
        await newCopy(next, copy)
        await next.screenshot({ path: info.outputPath(`${maker}-to-${other.name()}.png`) })
        expect((await state(next)).diagnostics.errorCount).toBe(0)
      } finally {
        await browser.close()
      }
    })
  }
})
