import { expect, mock, test } from 'bun:test'
import { PodCommandSchema, type PodState, type PodView } from '@contract/pod-wire'
import { PodHost } from './pod-host'

function lobby(): PodState {
  return {
    you: 6,
    host: 6,
    revision: 4,
    people: [2, 6].map((seat) => ({
      seat,
      name: 'Player ' + seat,
      connected: true,
      waiting: false,
      ready: false,
      challenging: null,
      playing: false,
    })),
    packSets: null,
    view: null,
    submitted: false,
    deck: null,
    duel: null,
    recovery: null,
  }
}

function worker() {
  const views: PodView[] = [2, 6].map((seat) => ({
    seat,
    round: 0,
    pick: 0,
    turn: 0,
    packId: seat,
    pack: ['Island', 'Forest'],
    pool: [],
    sidePicks: [],
    complete: false,
  }))
  return {
    catalogVersion: async () => 'catalog',
    releaseId: 'release',
    limited: mock(async () => views),
    dispose: mock(() => {}),
  }
}

test('a replacement host can resolve pending choices from the relay alone', async () => {
  const state = lobby()
  const first = worker()
  const host = new PodHost(() => first)
  const opening = await host.open(state, ['FDN', 'FDN', 'FDN'])
  expect(PodCommandSchema.parse(opening)).toEqual(opening)
  expect(opening.checkpoint.humans).toEqual([2, 6])
  host.dispose()
  expect(first.dispose).toHaveBeenCalledTimes(1)
  const { checkpoint } = opening
  const pending = [{ seat: 2, turn: 0, packId: 2, slot: 0, card: 'Island', sideboard: true }]
  const restored = worker()
  const replacement = new PodHost(() => restored)
  const next = { ...state, view: opening.views[1]!, revision: 5, recovery: { checkpoint, pending } }
  const proposal = await replacement.advance(next)
  expect(proposal.revision).toBe(5)
  expect(proposal.checkpoint.picks).toEqual(pending)
  expect(checkpoint.picks).toEqual([])
  expect(restored.limited).toHaveBeenCalledWith('draft-pod', {
    catalogVersion: 'catalog',
    seed: checkpoint.seed,
    humans: [2, 6],
    packSets: ['FDN', 'FDN', 'FDN'],
    picks: pending,
  })
  restored.releaseId = 'later'
  expect(await replacement.advance(next).catch((error: Error) => error.message)).toContain(
    'engine changed',
  )
  expect(restored.limited).toHaveBeenCalledTimes(1)
})
