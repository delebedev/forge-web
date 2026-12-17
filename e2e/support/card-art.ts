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
