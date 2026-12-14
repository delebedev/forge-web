import { errors, type Locator } from '@playwright/test'
import type { ActionCompletionState } from './action-completion'

export type ControlDispatch = (control: Locator) => Promise<boolean>

/**
 * Clicks a prompt control the caller just saw. Only finding it is bounded: a control that
 * no longer resolves within a second has been answered. The click then takes what the page
 * needs, including the app's own work on the click, and ends once the input is delivered:
 * these controls never navigate. A fixed budget over the whole click failed clicks that had
 * already landed on a loaded runner.
 */
export async function clickControl(control: Locator): Promise<boolean> {
  for (;;) {
    const element = await control.elementHandle({ timeout: 1_000 }).catch((error: unknown) => {
      if (error instanceof errors.TimeoutError) {
        return null
      }
      throw error
    })
    if (!element) {
      return false
    }
    try {
      await element.click({ noWaitAfter: true })
      return true
    } catch (error) {
      // A re-render replaced the node before the click; find the control again.
      if (!(error instanceof Error && error.message.includes('not attached to the DOM'))) {
        throw error
      }
    } finally {
      await element.dispose()
    }
  }
}

/** Semantic activation only: pointer hit testing belongs to native-pointer scenarios. */
export function requestDispatch(
  expected: ActionCompletionState,
  goalReached: () => Promise<boolean>,
  { stackOnly = false } = {},
): ControlDispatch {
  return async (control) => {
    if (await goalReached()) {
      return false
    }
    try {
      // Validation and activation share one browser task so locator waits cannot
      // submit a replacement decision after an asynchronous engine response.
      return await control.evaluate(
        (element, { before, stackOnly }) => {
          const state = window.__greState?.()
          if (
            !state?.connected ||
            state.gameOver ||
            state.matchId !== before.matchId ||
            (stackOnly && state.stack.length === 0) ||
            state.presentationLagging ||
            state.prompt?.waiting ||
            !before.request ||
            state.horizon?.respId !== before.request ||
            JSON.stringify(state.horizon) !== before.decision ||
            state.prompt?.interactionKey !== before.interaction ||
            !element.isConnected ||
            element.matches(':disabled')
          ) {
            return false
          }
          ;(element as HTMLElement).click()
          return true
        },
        { before: expected, stackOnly },
        { timeout: 100 },
      )
    } catch (error) {
      if (error instanceof errors.TimeoutError) {
        return false
      }
      throw error
    }
  }
}
