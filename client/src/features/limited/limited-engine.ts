import { z } from 'zod'
import type { DraftPackSets } from '@shared/api/course-records'
import { liveRelease } from '@shared/release/live-release'
import { BrowserEngine } from '@engine/worker/browser-engine'

const DraftStateSchema = z.object({
  packNumber: z.number().int(),
  pickNumber: z.number().int(),
  pack: z.array(z.string()),
  pool: z.array(z.string()),
  complete: z.boolean(),
  recommendation: z.string().nullish(),
})
const DraftResultSchema = z.object({
  pool: z.array(z.string()),
  botDecks: z.array(z.array(z.string())),
  suggestedDeck: z.array(z.string()).optional(),
})
const SealedPoolSchema = z.object({ pool: z.array(z.string()) })

export type DraftState = z.output<typeof DraftStateSchema>
export type DraftResult = z.output<typeof DraftResultSchema>
type LimitedRequest = { set: string; seed: number; catalogVersion: string }
export type DraftRequest = LimitedRequest & { picks: string[]; packSets?: DraftPackSets }

/** The worker commands the limited stores use; tests supply their own. */
export type LimitedEngine = {
  catalogVersion(): Promise<string>
  draft(request: DraftRequest): Promise<DraftState>
  completeDraft(request: DraftRequest): Promise<DraftResult>
  sealed(request: LimitedRequest): Promise<string[]>
  release(): void
}

/** Kept between picks so each pick skips the worker's cold start. */
const IDLE_MS = 5 * 60_000

type LimitedWorker = Pick<BrowserEngine, 'catalogVersion' | 'limited' | 'dispose'> & {
  diagnostics(): { failed: boolean }
}

/**
 * The draft and sealed stores share one worker. It is disposed by an explicit
 * release once no command runs, when the worker itself fails, or when idle.
 */
export function createLimitedEngine(
  create: () => LimitedWorker = () => new BrowserEngine(() => {}),
): LimitedEngine {
  let engine: LimitedWorker | null = null
  let idle: ReturnType<typeof setTimeout> | null = null
  /** Commands running on `engine`. */
  let active = 0

  function dispose(): void {
    if (idle) {
      clearTimeout(idle)
      idle = null
    }
    engine?.dispose()
    engine = null
    active = 0
  }

  async function run<T>(command: (engine: LimitedWorker) => Promise<T>): Promise<T> {
    if (idle) {
      clearTimeout(idle)
      idle = null
    }
    const current = (engine ??= create())
    active++
    try {
      return await command(current)
    } catch (error) {
      // A command error rejects only that command; a dead worker is replaced on the next one.
      if (engine === current && current.diagnostics().failed) {
        dispose()
        // An older release's engine files may be gone; the page then asks for a reload.
        void liveRelease.pageFailed()
      }
      throw error
    } finally {
      if (engine === current && --active === 0) {
        idle = setTimeout(dispose, IDLE_MS)
      }
    }
  }

  return {
    catalogVersion: () => run((engine) => engine.catalogVersion()),
    draft: (request) =>
      run(async (engine) => DraftStateSchema.parse(await engine.limited('draft', request))),
    completeDraft: (request) =>
      run(async (engine) =>
        DraftResultSchema.parse(await engine.limited('draft-complete', request)),
      ),
    sealed: (request) =>
      run(async (engine) => SealedPoolSchema.parse(await engine.limited('sealed', request)).pool),
    // A command another store still runs keeps the worker; its end arms the idle release.
    release: () => {
      if (active === 0) {
        dispose()
      }
    },
  }
}

export const limitedEngine = createLimitedEngine()
