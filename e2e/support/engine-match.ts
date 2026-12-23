import { expect, type Page } from '@playwright/test'
import { driveMatch } from '../../tools/browser-driver/runner.ts'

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

/** The advisor names no cards, so any creature will do. */
async function nameCard(page: Page, signal: AbortSignal | undefined, timeout: number) {
  const { horizon: asked } = await state(page)
  const prompt = page.locator('[data-prompt="cardNameInput"]')
  await prompt.getByRole('textbox', { name: 'Card name' }).fill('Grizzly Bears')
  await prompt.getByRole('button', { name: 'Name card', exact: true }).click()
  if (!signal) {
    await expect
      .poll(async () => (await state(page)).horizon?.promptKey, { timeout })
      .not.toBe(asked?.promptKey)
  }
}

/**
 * Sends the advisor's answer to the current decision and fails when the board does not take it.
 * `signal` is for an answer that kills the worker: it stops the wait for a board that never moves.
 */
export async function answerOne(
  page: Page,
  signal?: AbortSignal,
  progressTimeoutMs = 120_000,
): Promise<void> {
  if ((await state(page)).horizon?.kind === 'cardNameInput') {
    await nameCard(page, signal, progressTimeoutMs)
    return
  }
  let refused = ''
  // The board can move on while the advisor thinks, which refuses the advice before any click.
  for (let attempt = 0; attempt < 3; attempt++) {
    const { decisions, terminal } = await driveMatch(page, {
      maxActions: 1,
      timeoutMs: 2 * progressTimeoutMs,
      progressTimeoutMs,
      // One full wait, so a board that never moves is a failure and not a spent time budget.
      stallLimit: 1,
      ...(signal ? { signal } : {}),
    })
    if (terminal.kind === 'failure' || terminal.kind === 'interrupted') {
      if (signal) {
        return
      }
      throw new Error(`The driver could not answer: ${terminal.message}`)
    }
    const last = decisions.at(-1)
    if (terminal.kind !== 'budget' || (last && !last.rejection)) {
      return
    }
    refused = last
      ? `${last.before.horizon?.kind} (${last.proposal.intent}): ${last.rejection!.message}`
      : (terminal.message ?? terminal.kind)
  }
  throw new Error(`The driver could not answer: ${refused}`)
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
