import type { Page } from '@playwright/test'
import type { TranscriptBundle } from '../../client/src/engine/replay/gre-transcript'
export function collectConsoleErrors(page: Page): string[] {
  const errors: string[] = []
  page.on('console', (msg) => {
    if (msg.type() !== 'error') {
      return
    }
    errors.push(msg.text())
  })
  page.on('pageerror', (err) => errors.push(err.message))
  return errors
}

/** Read the same ordered browser journal used for replay and recovery. */
export async function readBrowserJournal(page: Page): Promise<TranscriptBundle | null> {
  return page.evaluate(async () => {
    const modulePath = '/src/engine/runtime/gre-store.ts'
    const { greStore } = await import(modulePath)
    return greStore.browserReplaySnapshot()
  })
}
