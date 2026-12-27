import { expect, mock, test } from 'bun:test'
import { webDraftCard } from '@shared/cards/catalog'
import type { DraftRequest, LimitedEngine } from './limited-engine'
import { tableLimitedRun, type TableLimitedRun } from './table-limited-run'

function fakeRuns() {
  let seed = 0
  const requestDraft = mock(async ({ picks }: DraftRequest) => ({
    packNumber: 0,
    pickNumber: picks.length,
    pack: picks.length ? [] : ['Island'],
    pool: picks,
    complete: picks.length === 1,
    recommendation: 'Island',
  }))
  const completeDraft = mock(async ({ picks }: DraftRequest) => ({
    pool: picks,
    botDecks: [['Mountain']],
    suggestedDeck: ['Island'],
  }))
  const sealed = mock<LimitedEngine['sealed']>(async () => ['Forest', 'Forest'])
  const run = tableLimitedRun(
    {
      catalogVersion: async () => 'catalog',
      draft: requestDraft,
      completeDraft,
      sealed,
      release: () => {},
    },
    async (names) => names.map(webDraftCard),
    () => ++seed,
  )
  return { run, requestDraft, completeDraft, sealed }
}

test('mixed-pack preparation replays picks within each independent pod', async () => {
  const { run, requestDraft, completeDraft } = fakeRuns()
  const first = await run.startDraft(['NEO', 'MOM', 'KHM'])
  const second = await run.startDraft(['NEO', 'MOM', 'KHM'])
  if (first.phase !== 'drafting' || second.phase !== 'drafting') {
    throw new Error('Expected opened packs')
  }

  const built = await run.pick(first, 'Island', true)
  expect(built).toEqual({
    phase: 'building',
    pool: [webDraftCard('Island')],
    suggestedDeck: ['Island'],
    sidePicks: ['Island'],
  })
  const firstRequest: DraftRequest = {
    set: 'NEO',
    packSets: ['NEO', 'MOM', 'KHM'],
    seed: 1,
    catalogVersion: 'catalog',
    picks: [],
  }
  expect(requestDraft.mock.calls).toEqual([
    [firstRequest],
    [{ ...firstRequest, seed: 2 }],
    [{ ...firstRequest, picks: ['Island'] }],
  ])
  expect(completeDraft.mock.calls).toEqual([[{ ...firstRequest, picks: ['Island'] }]])
  expect(second.pool).toEqual([])
  expect(second.sidePicks).toEqual([])
})

test('Sealed opens a separate pool and preserves duplicate cards', async () => {
  const { run, requestDraft, sealed } = fakeRuns()
  const expectedPool: TableLimitedRun = {
    phase: 'building',
    pool: [webDraftCard('Forest'), webDraftCard('Forest')],
  }
  expect(await run.startSealed('NEO')).toEqual(expectedPool)
  expect(await run.startSealed('NEO')).toEqual(expectedPool)
  expect(sealed.mock.calls).toEqual([
    [{ set: 'NEO', catalogVersion: 'catalog', seed: 1 }],
    [{ set: 'NEO', catalogVersion: 'catalog', seed: 2 }],
  ])
  expect(requestDraft).not.toHaveBeenCalled()
})
