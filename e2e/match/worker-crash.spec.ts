import { expect, test, type Page } from '@playwright/test'
import { workerSource } from '../../browser-engine/tools/browser-worker-source.mjs'

/**
 * The page's `onerror` gets no stack of a worker's uncaught error, so the released worker keeps it
 * for the failure diagnostic. This needs a real browser's workers and no engine or server.
 * `FORGE_WEB_ENGINE_BROWSER=webkit` runs it in WebKit, whose stacks differ from Chromium's.
 */

type Crash = { message: string; diagnostic: { runtime: string; crashStack?: string } }

async function crash(page: Page, source: string, thrown: string): Promise<Crash> {
  return page.evaluate(
    ({ source, thrown }) =>
      new Promise<Crash>((resolve) => {
        // The throw runs from a timer, as the engine's own code does.
        const bomb = `;addEventListener('message', (event) => {
          if (event.data.type === 'throw') { event.stopImmediatePropagation(); setTimeout(() => { ${thrown} }) }
        })`
        const worker = new Worker(URL.createObjectURL(new Blob([source, bomb])))
        worker.onerror = (event) => {
          event.preventDefault()
          worker.onmessage = ({ data }) => {
            if (data.event === 'failure-diagnostic') {
              worker.terminate()
              resolve({ message: event.message, diagnostic: data.data })
            }
          }
          worker.postMessage({ type: 'failure-diagnostic' })
        }
        worker.postMessage({ type: 'throw' })
      }),
    { source, thrown },
  )
}

test('a worker that dies of an uncaught error reports its stack', async ({ page }) => {
  const source = await workerSource()
  await page.route('**/worker-crash', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }),
  )
  await page.goto('/worker-crash')

  const overflow = await crash(page, source, 'const dive = () => 1 + dive(); dive()')
  expect(overflow.message).toContain('RangeError')
  expect(overflow.diagnostic.crashStack).toContain('dive')
  expect(overflow.diagnostic.crashStack).not.toMatch(/RangeError|blob:/)

  const silent = await crash(
    page,
    source,
    'const empty = () => { throw new RangeError() }; empty()',
  )
  expect(silent.diagnostic.crashStack).toContain('empty')

  const stackless = await crash(page, source, 'throw undefined')
  expect(stackless.diagnostic).toEqual({ runtime: 'unavailable' })
})
