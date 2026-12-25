import { expect } from '@playwright/test'
import { test } from '../support/demo-test'
import { atProductionOrigin, PRODUCTION_ORIGIN } from '../support/production-origin'

// The form sits in a frame from another origin. Only a browser shows that it gets the report's
// context, that a half-written report survives a stray Escape or click, and that focus returns.
test('feedback opens over the page and is not lost by accident', async ({
  page,
  baseURL,
}, info) => {
  await atProductionOrigin(page, baseURL!)
  await page.goto(`${PRODUCTION_ORIGIN}/play/game?traffic=smoke`)
  const trigger = page.getByRole('button', { name: 'Feedback', exact: true })
  const dialog = page.getByRole('dialog', { name: 'Feedback' })
  const form = page.frameLocator('iframe[title="Feedback form"]')

  await trigger.click()
  await expect(form.getByRole('textbox')).toBeVisible()
  const sent = new URL((await dialog.locator('iframe').getAttribute('src'))!).searchParams
  expect(Object.fromEntries(sent)).toMatchObject({ source: 'header', traffic: 'smoke' })
  expect(sent.get('report_id')).toBeTruthy()
  expect(sent.get('device_id')).toBeTruthy()

  // Nothing written: Escape simply closes.
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await expect(trigger).toBeFocused()

  await trigger.click()
  await form.getByRole('textbox').fill('The table is')
  await page.mouse.click(5, 5)
  await expect(dialog.getByRole('alert')).toContainText('What you wrote will be lost')
  await page.screenshot({ path: info.outputPath('feedback-ask.png') })
  await dialog.getByRole('button', { name: 'Keep writing' }).click()
  await expect(form.getByRole('textbox')).toHaveValue('The table is')
  // The frame keeps the keys pressed in it, so Escape reaches the dialog only from outside it.
  await dialog.getByRole('button', { name: 'Close', exact: true }).focus()
  await page.keyboard.press('Escape')
  await expect(dialog.getByRole('button', { name: 'Keep writing' })).toBeFocused()
  await dialog.getByRole('button', { name: 'Keep writing' }).click()

  await form.getByRole('button', { name: 'Send' }).click()
  const thanks = page.getByRole('dialog', { name: 'Thank you' })
  await expect(thanks.getByText('Your feedback was sent.')).toBeVisible()
  await page.keyboard.press('Enter')
  await expect(thanks).toBeHidden()
  await expect(trigger).toBeFocused()
  expect(page.context().pages()).toHaveLength(1)
})

test('a blocked form offers the new tab', async ({ page, baseURL }) => {
  await atProductionOrigin(page, baseURL!)
  await page.context().route('https://tally.so/embed/**', (route) => route.abort())
  await page.goto(`${PRODUCTION_ORIGIN}/play/game?traffic=smoke`)
  await page.getByRole('button', { name: 'Feedback', exact: true }).click()
  await expect(page.getByRole('link', { name: 'Open it in a new tab' })).toHaveAttribute(
    'href',
    /^https:\/\/tally\.so\/r\/pbGADP\?report_id=/,
    { timeout: 15_000 },
  )
})
