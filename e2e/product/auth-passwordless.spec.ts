import { expect, test, type Page } from '@playwright/test'
import { uniqueEmail } from '../support/sign-in'

const LOGIN_CODE = '123456'

async function loginWithEmailCode(page: Page, email = uniqueEmail('playwright')) {
  await page.goto('/login')
  await page.getByTestId('auth-email').fill(email)
  await page.getByTestId('auth-start').click()
  await expect(page.getByTestId('auth-code')).toBeVisible()
  await page.getByTestId('auth-code').fill(LOGIN_CODE)
  await page.getByTestId('auth-verify').click()
  await expect(page).toHaveURL(/\/play\/game/)
}

test('email code login creates a session', async ({ page }) => {
  await loginWithEmailCode(page)

  await page.goto('/play/game')
  await expect(page).not.toHaveURL(/\/login/)
})

test('email code login persists after reload', async ({ page }) => {
  await loginWithEmailCode(page)

  await page.reload()
  await expect(page).toHaveURL(/\/play\/game/)
})

test('logout clears the session', async ({ page }) => {
  await loginWithEmailCode(page)

  await page.getByRole('button', { name: 'Account', exact: true }).click()
  await page.getByRole('button', { name: 'Sign out', exact: true }).click()
  await expect(page).toHaveURL(/\/login/)
  // Logout is a same-framework transition now that /login is React-owned
  // too (see client/src/shared/auth/auth.ts, setAuthNavigator) — assert the
  // page actually re-rendered into the login form, not just that the URL
  // bar changed underneath a frozen tree.
  await expect(page.getByTestId('auth-email')).toBeVisible()
})

test('invalid email code stays on login', async ({ page }) => {
  await page.goto('/login')
  await page.getByTestId('auth-email').fill(uniqueEmail('playwright-invalid'))
  await page.getByTestId('auth-start').click()
  await expect(page.getByTestId('auth-code')).toBeVisible()

  await page.getByTestId('auth-code').fill('000000')
  await page.getByTestId('auth-verify').click()

  await expect(page.getByRole('alert')).toContainText('invalid or expired')
  await expect(page).toHaveURL(/\/login/)
})

test('account routes ask for sign-in and return the player there', async ({ page }) => {
  await page.goto('/decks/saved-deck')
  await expect(page.getByRole('heading', { name: 'Sign in to save decks.' })).toBeVisible()
  await page.getByTestId('auth-email').fill(uniqueEmail('decks'))
  await page.getByTestId('auth-start').click()
  await page.getByTestId('auth-code').fill(LOGIN_CODE)
  await page.getByTestId('auth-verify').click()
  await expect(page).toHaveURL(/\/decks\/saved-deck$/)
  await expect(page.getByRole('button', { name: 'Import deck' })).toBeVisible()
})

test('a visitor can sign in from the decks page', async ({ page }, testInfo) => {
  await page.goto('/decks')
  await page.getByRole('link', { name: 'Sign in', exact: true }).click()
  await expect(page).toHaveURL(/\/login\?returnTo=%2Fdecks$/)
  await expect(page.getByRole('heading', { name: 'Sign in to save decks.' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Back' })).toHaveAttribute('href', '/decks')
  await expect(page.getByTestId('auth-email')).toBeVisible()
  await page.screenshot({ path: testInfo.outputPath('decks-guest-login.png') })
})
