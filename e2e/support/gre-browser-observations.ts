import type { Page } from '@playwright/test'
import type { TranscriptBundle } from '../../client/src/engine/replay/gre-transcript'

/** Read the same ordered browser journal used for replay and recovery. */
export async function readBrowserJournal(page: Page): Promise<TranscriptBundle | null> {
  return page.evaluate(async () => {
    const modulePath = '/src/engine/runtime/gre-store.ts'
    const { greStore } = await import(modulePath)
    return greStore.browserReplaySnapshot()
  })
}
