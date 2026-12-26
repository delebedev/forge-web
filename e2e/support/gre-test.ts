import { expect, test as base, type Page } from '@playwright/test'
import { stubCardArt } from './card-art'
import { signIn } from './sign-in'

export const test = base.extend({
  page: async ({ page }, use) => {
    await stubCardArt(page)
    await use(page)
  },
})

export function handZone(page: Page) {
  return page.locator('[data-zone="hand"][data-owner="self"] [data-card]')
}

// The longest engine wait; shorter test budgets end the wait earlier so a stalled
// start reports its state instead of a bare test timeout.
const ENGINE_WAIT_LIMIT_MS = 240_000
const ENGINE_WAIT_MARGIN_MS = 20_000

/** How long an engine wait may take inside the current test's budget. */
function engineWaitTimeout(limit = ENGINE_WAIT_LIMIT_MS): number {
  const budget = test.info().timeout
  return budget ? Math.min(limit, budget - ENGINE_WAIT_MARGIN_MS) : limit
}

/** Match and engine state plus the startup and error messages the page shows. */
async function engineStartSnapshot(page: Page): Promise<unknown> {
  return page
    .evaluate(async () => {
      const state = window.__greState?.()
      const engine = await Promise.race([
        window.__greBrowserDiagnostics?.().catch((cause: unknown) => String(cause)),
        new Promise((resolve) => setTimeout(() => resolve('no reply within 2 s'), 2_000)),
      ])
      const deckList = document.querySelector<HTMLTextAreaElement>('[role="dialog"] textarea')
      return {
        url: location.pathname,
        status: state?.status ?? null,
        connected: state?.connected ?? null,
        horizon: state?.horizon ?? null,
        lastMessage: state?.diagnostics.lastMessage ?? null,
        engine: engine ?? null,
        deckListLength: deckList?.value.length ?? null,
        dialogButtons: [...document.querySelectorAll('[role="dialog"] button')].map(
          (button) =>
            `${button.textContent?.trim()}${(button as HTMLButtonElement).disabled ? ' (disabled)' : ''}`,
        ),
        alerts: [...document.querySelectorAll('[role="alert"], [role="status"]')]
          .map((node) => node.textContent?.trim())
          .filter(Boolean),
      }
    })
    .catch((cause: unknown) => ({ unavailable: String(cause) }))
}

/** Waits for an engine-backed condition and reports the engine's state if it never holds. */
async function waitForEngine(
  page: Page,
  what: string,
  condition: () => Promise<boolean>,
  timeout = engineWaitTimeout(),
): Promise<void> {
  try {
    await expect.poll(condition, { timeout }).toBe(true)
  } catch (error) {
    throw new Error(
      `${what} after ${timeout} ms: ${JSON.stringify(await engineStartSnapshot(page))}`,
      { cause: error },
    )
  }
}

export async function waitForBrowserGameReady(page: Page): Promise<void> {
  await waitForEngine(page, 'Browser game not ready', () =>
    page.evaluate(() => {
      const state = window.__greState?.()
      return Boolean(state?.connected && state.horizon)
    }),
  )
}

/**
 * Cookie-based login: POST /api/auth/request-code + /api/auth/verify with
 * the fixed dev code (LEYLINE_WEB_LOGIN_CODE=123456, set by the test boot
 * command). page.request shares the page's cookie jar, so the resulting
 * web_session cookie is already attached for subsequent page.goto() calls.
 * Returns the email used, in case a caller wants a stable per-test identity.
 */
export async function authenticateShell(page: Page, username = 'denis'): Promise<string> {
  return (await signIn(page, username)).email
}

export { expect }
