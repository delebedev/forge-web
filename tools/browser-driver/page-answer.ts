import type { JSHandle, Page } from '@playwright/test'

/**
 * Runs an async call in the page and returns its answer; `ask` wraps the call's promise as
 * `{ answer }`.
 *
 * Use it instead of `page.evaluate` for a call that waits on the engine or the network. Chromium
 * holds an awaited promise only weakly: when garbage collection runs between the answer and
 * Chromium's own callback, `page.evaluate` drops the answer and fails with "Execution context was
 * destroyed, most likely because of a navigation", though the page never changed. The handle to
 * the wrapper keeps the promise alive until its answer is read.
 */
export async function pageAnswer<T, Arg = undefined>(
  page: Page,
  ask: (arg: Arg) => { answer: Promise<T> | undefined },
  arg?: Arg,
): Promise<T> {
  const asked: JSHandle<{ answer: Promise<T> | undefined }> = await page.evaluateHandle(
    ask as (arg: unknown) => { answer: Promise<T> | undefined },
    arg as unknown,
  )
  try {
    const answer = await asked.evaluateHandle((held) => held.answer)
    return (await answer.jsonValue()) as T
  } finally {
    // A closed page has already let go of it.
    await asked.dispose().catch(() => undefined)
  }
}
