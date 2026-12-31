// Manual proof of match copies, which are off by default. Every resume here must reach the same
// decision, from a copy of the engine or, when that is in doubt, from the inputs as without one.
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
    localStorage.setItem('forge-web.engine.matchCopies', 'on')
    // Copies are for Chrome on a desktop only, which a headless or another browser is not.
    Object.defineProperty(navigator, 'userAgentData', {
      value: { brands: [{ brand: 'Google Chrome' }], mobile: false, platform: 'macOS' },
    })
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
    actions: before.actions,
    gameOver: false,
  })
}

const count = (sent: Command[], type: string) =>
  sent.filter((command) => command.type === type).length

test('a match goes on from a copy of its engine, and from its inputs when the copy is damaged', async ({
  page,
}, info) => {
  test.setTimeout(900_000)
  await hideCardArt(page)
  await pinSeed(page, 42)
  await watchEngine(page)
  await signIn(page, 'match-copy')
  await startGame(page, { format: 'Constructed', seed: 42 })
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
  let before = await state(page)
  let began = Date.now()
  await page.reload({ waitUntil: 'domcontentloaded' })
  await backAt(page, before)
  info.annotations.push({ type: 'copy to board', description: `${Date.now() - began} ms` })
  let sent = await commands(page)
  expect(count(sent, 'load-image')).toBe(1)
  expect(count(sent, 'start')).toBe(0)
  expect(count(sent, 'send')).toBeLessThan(played)
  await page.screenshot({ path: info.outputPath('from-the-copy.png') })

  // It plays on, is copied again, and goes on once more.
  copy = await newCopy(page, copy)
  const turn = (await state(page)).turn
  await playToTurn(page, turn + 1)
  copy = await newCopy(page, copy)
  before = await state(page)
  await page.reload({ waitUntil: 'domcontentloaded' })
  await backAt(page, before)
  sent = await commands(page)
  expect(count(sent, 'load-image')).toBe(1)
  expect(count(sent, 'start')).toBe(0)

  // The worker dies under an answer: its replacement goes on from the copy, and takes the answer.
  copy = await newCopy(page, copy)
  before = await state(page)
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
  began = Date.now()
  await page.reload({ waitUntil: 'domcontentloaded' })
  await backAt(page, before)
  info.annotations.push({ type: 'inputs to board', description: `${Date.now() - began} ms` })
  sent = await commands(page)
  expect(count(sent, 'load-image')).toBe(0)
  expect(count(sent, 'start')).toBe(1)
  await playOne(page)
  expect((await state(page)).diagnostics.errorCount).toBe(0)
  for (const { type, description } of info.annotations) {
    console.log(`${type}: ${description}`)
  }
})
