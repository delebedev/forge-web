import type { Page } from '@playwright/test'

export const PRODUCTION_ORIGIN = 'https://forgeweb.app'

/**
 * Serves the suite's own site to the page at the production origin, the only one that sends
 * feedback, with a stand-in for the form. Nothing reaches the live site or the real form.
 */
export async function atProductionOrigin(page: Page, baseURL: string): Promise<void> {
  const context = page.context()
  await context.route(/^https:\/\/(?:[^/]+\.)?(?:forgeweb\.app|tally\.so)\//, (route) =>
    route.abort(),
  )
  await context.route(`${PRODUCTION_ORIGIN}/**`, async (route) => {
    const url = route.request().url().replace(PRODUCTION_ORIGIN, baseURL)
    await route.fulfill({ response: await route.fetch({ url, maxRedirects: 0 }) })
  })
  await context.routeWebSocket(/forgeweb\.app/, () => {})
  await context.route('https://tally.so/embed/**', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: `<!doctype html><label>Report <textarea></textarea></label><button>Send</button><script>
        const tell = (event) => parent.postMessage(JSON.stringify({ event }), '*')
        document.querySelector('button').onclick = () => tell('Tally.FormSubmitted')
        tell('Tally.FormLoaded')
      </script>`,
    }),
  )
}
