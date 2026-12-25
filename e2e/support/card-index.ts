import { createHash } from 'node:crypto'
import type { BrowserContext } from '@playwright/test'

/** Serves a card index that knows one card, "Test Bolt", and no engine. Returns its files' paths. */
export async function stubCardIndex(
  context: BrowserContext,
  onRequest?: (path: string) => void,
): Promise<string[]> {
  const files = {
    'catalog/card-index.json.br': {
      catalogVersion: 'check',
      sets: [],
      cards: [{ grpId: 1, name: 'Test Bolt', types: 'Instant', rulesText: 'Deals 3 damage.' }],
    },
    'catalog/card-images.json.br': {},
  }
  const assets = Object.entries(files).map(([path, content]) => {
    const body = JSON.stringify(content)
    const contentSha256 = createHash('sha256').update(body).digest('hex')
    // The browser gets the content; the stored size and hash are those of the compressed file.
    return {
      path,
      url: `/browser-engine/objects/${contentSha256}`,
      bytes: 1,
      sha256: 'compressed',
      contentBytes: body.length,
      contentSha256,
      body,
    }
  })
  await context.route('**/browser-engine/**', (route) => {
    const { pathname } = new URL(route.request().url())
    onRequest?.(pathname)
    if (pathname === '/browser-engine/release.json') {
      return route.fulfill({
        json: { schemaVersion: 2, releaseId: 'check', assets, startupAssets: [], runtimes: {} },
      })
    }
    const asset = assets.find(({ url }) => url === pathname)
    return asset ? route.fulfill({ body: asset.body }) : route.abort()
  })
  return assets.map(({ url }) => url)
}
