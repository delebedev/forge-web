import type { DraftCard } from '@shared/api/contracts'
import type { DraftPackSets } from '@shared/api/course-records'
import { webDraftCards } from '@shared/cards/catalog'
import { newSeed } from './course'
import type { DraftRequest, LimitedEngine } from './limited-engine'

type Picking = {
  phase: 'drafting'
  request: DraftRequest
  pack: DraftCard[]
  pool: DraftCard[]
  round: number
  pick: number
  recommendation: string | null
  sidePicks: string[]
}

export type TableLimitedRun =
  Picking | { phase: 'building'; pool: DraftCard[]; suggestedDeck?: string[]; sidePicks?: string[] }

/** Prepare a pool within this page's table flow. Each new run gets its own seed. */
export function tableLimitedRun(engine: LimitedEngine, cards = webDraftCards, seed = newSeed) {
  async function draftStep(request: DraftRequest, sidePicks: string[]): Promise<TableLimitedRun> {
    const state = await engine.draft(request)
    if (state.complete) {
      const result = await engine.completeDraft(request)
      return {
        phase: 'building',
        pool: await cards(result.pool),
        suggestedDeck: result.suggestedDeck,
        sidePicks,
      }
    }
    const [pack, pool] = await Promise.all([cards(state.pack), cards(state.pool)])
    return {
      phase: 'drafting',
      request,
      pack,
      pool,
      round: state.packNumber,
      pick: state.pickNumber,
      recommendation: state.recommendation ?? null,
      sidePicks,
    }
  }

  async function newRequest(set: string) {
    return { set, seed: seed(), catalogVersion: await engine.catalogVersion() }
  }

  return {
    async startDraft(packSets: DraftPackSets): Promise<TableLimitedRun> {
      return draftStep({ ...(await newRequest(packSets[0])), packSets, picks: [] }, [])
    },
    async startSealed(set: string): Promise<TableLimitedRun> {
      const pool = await engine.sealed(await newRequest(set))
      return { phase: 'building', pool: await cards(pool) }
    },
    pick(draft: Picking, name: string, toSideboard?: boolean): Promise<TableLimitedRun> {
      const request = { ...draft.request, picks: [...draft.request.picks, name] }
      return draftStep(request, toSideboard ? [...draft.sidePicks, name] : draft.sidePicks)
    },
  }
}
