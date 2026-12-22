import { expect, type Page } from '@playwright/test'
import { driveMatch } from '../../tools/browser-driver/runner.ts'
import type { CopilotProposal } from '../../tools/browser-driver/types.ts'

/** Drives a browser engine match: a seeded start, the advisor's plays, and the board settling. */

export type GameStart = { format: 'Constructed' | 'Commander'; seed: number } | { puzzle: string }

export async function pinSeed(page: Page, seed: number): Promise<void> {
  await page.addInitScript((value) => {
    const original = crypto.getRandomValues.bind(crypto)
    Object.defineProperty(crypto, 'getRandomValues', {
      value: <T extends ArrayBufferView | null>(values: T): T => {
        if (values instanceof Uint32Array && values.length === 1) {
          values[0] = value
          return values
        }
        return original(values)
      },
    })
  }, seed)
}

export async function horizon(page: Page, timeout = 240_000): Promise<void> {
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const state = window.__greState?.()
          return Boolean(state?.horizon && !state.presentationLagging) || Boolean(state?.gameOver)
        }),
      { timeout },
    )
    .toBe(true)
}

export const state = (page: Page) => page.evaluate(() => window.__greState!()!)

/** Sends the advisor's answer to the current decision. `signal` stops waiting for the board to move. */
export async function answerOne(page: Page, signal?: AbortSignal): Promise<void> {
  await driveMatch(page, {
    maxActions: 1,
    timeoutMs: 120_000,
    progressTimeoutMs: 60_000,
    stallLimit: 4,
    getAdvice: () => page.evaluate(() => window.__greBrowserAdvice()) as Promise<CopilotProposal>,
    ...(signal ? { signal } : {}),
  })
}

export async function playOne(page: Page): Promise<void> {
  await answerOne(page)
  await horizon(page)
}

export async function startGame(page: Page, game: GameStart): Promise<void> {
  if ('puzzle' in game) {
    await page.goto(`/challenge/${game.puzzle}?traffic=smoke`)
  } else {
    await page.goto('/play/game?traffic=smoke')
    await page.getByRole('button', { name: game.format, exact: true }).click()
    if (game.format === 'Constructed') {
      await page.getByRole('button', { name: 'Red Burn 60 cards' }).click()
      await page.getByRole('combobox', { name: 'AI opponent' }).selectOption('mirror')
    }
    await page.getByRole('button', { name: 'Start game', exact: true }).click()
  }
  await horizon(page)
}

export async function endMatch(page: Page) {
  const view = page
    .getByRole('dialog')
    .getByRole('button', { name: 'View battlefield', exact: true })
  if (await view.isVisible()) {
    await view.click()
  }
  await page.getByRole('button', { name: 'Board options', exact: true }).click({ timeout: 10_000 })
  await page.getByRole('button', { name: 'End Match', exact: true }).click()
}
