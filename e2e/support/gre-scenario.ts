import { readFileSync } from 'node:fs'
import { test, type Page } from '@playwright/test'
import {
  appLoaded,
  enterWarmApp,
  expect,
  isNavigationError,
  waitForBrowserGameReady,
} from './gre-test'

/**
 * Set up the real runtime; all scenario actions remain visible browser input.
 * `launch` adds start options such as a challenge's label, objective and turn limit.
 */
export async function startScenario(
  page: Page,
  name: string,
  seed?: number,
  launch: Record<string, unknown> = {},
): Promise<void> {
  const text = readFileSync(new URL(`../fixtures/${name}.pzl`, import.meta.url), 'utf8')
  await startPuzzle(page, name, text, seed, launch)
}

/** Start puzzle `text` as challenge `name` in the real runtime. */
export async function startPuzzle(
  page: Page,
  name: string,
  text: string,
  seed?: number,
  launch: Record<string, unknown> = {},
): Promise<void> {
  // A loaded app starts the match in place and keeps its engine.
  if (await appLoaded(page)) {
    await enterWarmApp(page)
  } else {
    await page.goto('/play/game?traffic=smoke')
  }
  const start = () =>
    page.evaluate(
      async ({ name, text, seed, launch }) => {
        const modulePath = '/src/engine/runtime/gre-session.ts'
        const { greSession } = await import(modulePath)
        const config = {
          execution: 'browser' as const,
          gameType: 'puzzle' as const,
          returnPath: '/play/game',
          challengeId: name,
          puzzleText: text,
          ...(seed === undefined ? {} : { seed }),
          ...launch,
        }
        greSession.startBrowser(config)
      },
      { name, text, seed, launch },
    )
  try {
    await start()
  } catch (error) {
    // A warm page can reload under the start, as under `enterWarmApp`, and the reload destroys
    // the context the start runs in. Once the start reached the match route, the reloaded match
    // route restores the saved setup and starts it; before that, the start is lost: repeat it.
    if (!isNavigationError(error)) {
      throw error
    }
    await page.waitForLoadState('load')
    await expect.poll(() => appLoaded(page), { timeout: 20_000 }).toBe(true)
    test.info().annotations.push({ type: 'start-reloaded', description: page.url() })
    if (!/\/match\/puzzle/.test(page.url())) {
      await enterWarmApp(page)
      await start()
    }
  }
  await page.waitForURL(/\/match\/puzzle/, { timeout: 20_000 })
  await waitForBrowserGameReady(page)
}
