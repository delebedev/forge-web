import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'

type Release = { releaseId: string; assets: { url: string }[] }

/**
 * Serves an engine that `replace` later puts another in front of, as a release does. The built
 * engine plays both, under two ids, unless EARLIER_ENGINE_DIR holds a `browser-engine` directory
 * of an earlier release: that one is then the first.
 */
export async function serveReplacedEngine(page: Page) {
  const read = (dir: string) =>
    JSON.parse(readFileSync(join(dir, 'release.json'), 'utf8')) as Release
  const built = read('client/public/browser-engine')
  const dir = process.env['EARLIER_ENGINE_DIR']
  const earlier = dir ? read(dir) : built
  const today = dir ? built : { ...built, releaseId: 'f'.repeat(64) }
  let live = earlier
  await page.route('**/browser-engine/release.json', (route) => route.fulfill({ json: live }))
  await page.route('**/browser-engine/releases/*.json', (route) =>
    route.request().url().endsWith(`/${earlier.releaseId}.json`)
      ? route.fulfill({ json: earlier })
      : route.fulfill({ status: 404 }),
  )
  if (dir) {
    await page.route('**/browser-engine/objects/**', (route) => {
      const { pathname } = new URL(route.request().url())
      const file = join(dir, pathname.replace('/browser-engine/', ''))
      if (!existsSync(file)) {
        return route.fallback()
      }
      const type = /\.(wasm|json|js)(\.br)?$/.exec(pathname)?.[1] ?? ''
      return route.fulfill({
        path: file,
        headers: {
          'Content-Type':
            { wasm: 'application/wasm', json: 'application/json', js: 'text/javascript' }[type] ??
            'application/octet-stream',
          ...(pathname.endsWith('.br') ? { 'Content-Encoding': 'br' } : {}),
        },
      })
    })
  }
  return {
    earlier: earlier.releaseId,
    today: today.releaseId,
    replace: () => {
      live = today
    },
  }
}

/** The id of the engine that the page's match runs on. */
export const engineBuild = (page: Page) =>
  page.evaluate(
    () =>
      (
        JSON.parse(sessionStorage.getItem('forge:gre:lastMatchConfig') ?? '{}') as {
          engineBuild?: string
        }
      ).engineBuild,
  )
