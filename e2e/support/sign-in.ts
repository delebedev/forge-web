import { randomUUID } from 'node:crypto'
import { expect, type Page } from '@playwright/test'

/**
 * A login email no other test shares. Two workers that sign in with one email meet the resend
 * cooldown: the second request is refused and one of the two verifications finds no code.
 */
export function uniqueEmail(prefix: string): string {
  return `${prefix}-${randomUUID()}@example.test`
}

/** Signs in through the login form, which the page must already show. */
export async function signInWithCode(page: Page, email: string, code: string): Promise<void> {
  const request = page.getByRole('form', { name: 'Request login code' })
  await request.getByLabel('Email', { exact: true }).fill(email)
  await request.getByRole('button', { name: 'Continue', exact: true }).click()
  const verify = page.getByRole('form', { name: 'Verify login code' })
  await verify.getByRole('textbox', { name: /^Login code/ }).fill(code)
  await verify.getByRole('button', { name: 'Continue', exact: true }).click()
  await expect(page).toHaveURL(/\/play\/game$/)
}

/**
 * Signs the page's cookie jar in with the fixed e2e login code (`LEYLINE_WEB_LOGIN_CODE=123456`,
 * set by the managed server), so later navigations carry the session. A failure names its step.
 */
export async function signIn(
  page: Page,
  prefix: string,
): Promise<{ email: string; playerId: string }> {
  const email = uniqueEmail(prefix)
  const requested = await page.request.post('/api/auth/request-code', { data: { email } })
  expect(requested.status(), 'POST /api/auth/request-code').toBe(204)
  const verified = await page.request.post('/api/auth/verify', {
    data: { email, code: '123456' },
  })
  expect(verified.status(), `POST /api/auth/verify: ${await verified.text()}`).toBe(200)
  return { email, playerId: ((await verified.json()) as { playerId: string }).playerId }
}
