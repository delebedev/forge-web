import type { Page } from '@playwright/test'

// An 8x8 grey PNG: the page draws it as loaded art without reaching the card art CDN.
const STUB_ART = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAD0lEQVR4nGNowAEYhpYEAILzYAGc7g8kAAAAAElFTkSuQmCC',
  'base64',
)

// The CDN, and the card data API's image redirects (`format=image`).
const CARD_ART = /^https:\/\/(?:cards\.scryfall\.io|api\.scryfall\.com)\//

/** Serves every card image the page requests from the card art CDN as a loaded stub image. */
export async function stubCardArt(page: Page): Promise<void> {
  await page.route(CARD_ART, (route) =>
    route.fulfill({ status: 200, contentType: 'image/png', body: STUB_ART }),
  )
}

/** Hides card art on every page, as docs/local-iteration.md describes; call it before the first `goto`. */
export async function hideCardArt(page: Page): Promise<void> {
  await page.addInitScript(() => localStorage.setItem('forge-web.hide-card-art', 'true'))
}

/** The card pictures the page asks for from now on. With card art hidden there are none. */
export function cardArtRequests(page: Page): string[] {
  const asked: string[] = []
  page.on('request', (request) => {
    const url = request.url()
    // Our own image route redirects to the CDN. The letter's face and the landing board are bundled,
    // and the dev server also asks for a bundled picture as a script.
    const bundled =
      request.resourceType() === 'image' &&
      /\/(?:gingerbrute-face|landing-board)[^/]*\.webp/.test(url)
    if (CARD_ART.test(url) || url.includes('/api/public/cards/image?') || bundled) {
      asked.push(url)
    }
  })
  return asked
}
