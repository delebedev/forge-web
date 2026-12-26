/**
 * Browser adapter for action completion. YAML owns gameplay intent and control
 * mode. Reuse its changing result after resolve_stack; an already-met invariant
 * cannot establish completion. The scenario may allow resolution to end at a
 * prompt, which remains unanswered.
 * The pure request/presentation rules live in action-completion.ts.
 */
import { test, type Page } from '@playwright/test'
import { requestDispatch } from './gre-request-dispatch'
import { waitForActionResult, type ActionCompletionState } from './action-completion'

export async function completionState(page: Page): Promise<ActionCompletionState> {
  return page.evaluate(() => {
    const state = window.__greState?.()
    if (!state) {
      throw new Error('gameplay state unavailable')
    }
    return {
      decision: state.horizon ? JSON.stringify(state.horizon) : null,
      request: state.horizon?.respId ?? 0,
      gameStateId: state.horizon?.gameStateId ?? state.gsId,
      matchId: state.matchId,
      interaction: state.prompt?.interactionKey,
      kind: state.horizon?.kind ?? null,
      stack: state.stack.length,
      // The engine can publish a choice before the board has committed
      // its controls. Keep the same request boundary through that render.
      lagging:
        state.presentationLagging ||
        !!(
          state.prompt &&
          state.horizon?.kind !== 'actions' &&
          !state.gameOver &&
          !document.querySelector(`[data-prompt="${state.prompt.kind}"]`)
        ),
      waiting: state.prompt?.waiting === true,
      terminal: state.gameOver,
      connected: state.connected,
      errors: state.diagnostics.errorCount + state.diagnostics.rejectionCount,
    }
  })
}

export async function resolveResult(
  page: Page,
  options: {
    before: ActionCompletionState
    result: (state: ActionCompletionState) => Promise<boolean>
    expected: unknown
    expectedPrompt?: boolean | 'attackers' | 'blockers'
    nextPrompt?: (kind: string | null) => Promise<boolean>
    mayStopAtPrompt?: (kind: string | null) => boolean
  },
): Promise<void> {
  await test.step('resolve gameplay result', async () => {
    try {
      await waitForActionResult({
        before: options.before,
        read: () => completionState(page),
        result: options.result,
        expectedPrompt: options.expectedPrompt,
        nextPrompt: options.nextPrompt,
        mayStopAtPrompt: options.mayStopAtPrompt,
        pass: async (state) => {
          const scope = page.locator('[data-board]:not([data-stack="0"])')
          const pass = scope
            .getByRole('button', { name: /^(Pass|Next|End turn|Resolve|Pass priority)$/ })
            .and(page.locator('button:not([data-action-key])'))
            .filter({ visible: true })
            .first()
          return requestDispatch(state, async () => false, { stackOnly: true })(pass)
        },
        pause: () => page.waitForTimeout(50),
      })
    } catch (error) {
      const last = await page.evaluate(() => window.__greState?.()).catch(() => null)
      throw new Error(
        `${String(error)}\nExpected: ${JSON.stringify(options.expected)}\nLast gameplay state: ${JSON.stringify(last)}`,
        { cause: error },
      )
    }
  })
}
