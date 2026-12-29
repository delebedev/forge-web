import { expect, mock, test } from 'bun:test'
import { PodCommandSchema, type PodChoice, type PodState, type PodView } from '@contract/pod-wire'
import { BrowserEngineFailure } from '@engine/worker/browser-engine'
import { DraftEngineChanged, PodHost } from './pod-host'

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
  expect(restored.limited).toHaveBeenCalledTimes(1)
})

const choice = (seat: number): PodChoice => ({
  seat,
  turn: 0,
  packId: seat,
  slot: 0,
  card: 'Island',
  sideboard: false,
})

type Replay = (picks: PodChoice[]) => PodView[]

/** The seats that chose wait for the others. */
const deal: Replay = (picks) =>
  [2, 6].map((seat) => {
    const chosen = picks.some((pick) => pick.seat === seat)
    return {
      seat,
      round: 0,
      pick: 0,
      turn: 0,
      packId: chosen ? null : seat,
      pack: chosen ? [] : ['Island', 'Forest'],
      pool: chosen ? ['Island'] : [],
      sidePicks: [],
      complete: false,
    }
  })

function engine(release: string, replay = deal) {
  return {
    catalogVersion: async () => 'catalog of ' + release,
    releaseId: release,
    limited: mock(async (_: string, request: Record<string, unknown>) =>
      replay(request['picks'] as PodChoice[]),
    ),
    dispose: () => {},
  }
}

/** Seat 2 chose and the relay has the commit. Seat 6 has chosen since. */
async function halfway(): Promise<PodState> {
  const host = new PodHost(() => engine('first'))
  const state = lobby()
  const { checkpoint } = await host.open(state, ['FDN', 'FDN', 'FDN'])
  const recovery = { checkpoint, pending: [choice(2)] }
  const commit = await host.advance({ ...state, recovery })
  return {
    ...state,
    revision: 6,
    view: commit.views[1]!,
    recovery: { checkpoint: commit.checkpoint, pending: [choice(6)] },
  }
}

const goOn = (state: PodState, next: ReturnType<typeof engine>) =>
  new PodHost(() => next).advance(state)

test('a draft goes on with another engine that rebuilds every view', async () => {
  const state = await halfway()
  // What it deals after the next pick is its own.
  const next = engine('second', (picks) =>
    picks.length < 2 ? deal(picks) : deal([]).map((view) => ({ ...view, pack: ['Swamp'] })),
  )
  const commit = await goOn(state, next)
  expect(commit.views[0]!.pack).toEqual(['Swamp'])
  expect(commit.checkpoint).toMatchObject({
    releaseId: 'second',
    catalogVersion: 'catalog of second',
    seed: state.recovery!.checkpoint.seed,
    picks: [choice(2), choice(6)],
  })
  expect(next.limited.mock.calls.map(([, request]) => request)).toEqual([
    expect.objectContaining({ catalogVersion: 'catalog of second', picks: [choice(2)] }),
    expect.objectContaining({ catalogVersion: 'catalog of second', picks: [choice(2), choice(6)] }),
  ])

  // The new checkpoint belongs to the second engine: no check there, and a third can follow.
  const later = { ...state, recovery: { checkpoint: commit.checkpoint, pending: [choice(2)] } }
  next.limited.mockClear()
  await goOn(later, next)
  expect(next.limited).toHaveBeenCalledTimes(1)
  expect(
    (
      await goOn(
        later,
        engine('third', () => commit.views),
      )
    ).checkpoint.releaseId,
  ).toBe('third')
})

test("a draft ends when another engine changes one other player's view", async () => {
  const state = await halfway()
  for (const change of [
    { pool: ['Forest'] },
    { sidePicks: ['Island'] },
    { packId: 9 },
    { round: 1 },
  ]) {
    const next = engine('second', (picks) =>
      deal(picks).map((view) => (view.seat === 2 ? { ...view, ...change } : view)),
    )
    expect(await goOn(state, next).catch((error: unknown) => error)).toBeInstanceOf(
      DraftEngineChanged,
    )
    expect(next.limited).toHaveBeenCalledTimes(1)
  }
})

test.each([
  ['a refusal', { kind: 'command-error' }, true],
  ['a crash', { kind: 'command-error', engineTrapped: true }, false],
  ['a timeout', { kind: 'timeout' }, false],
] as const)('a check that fails with %s ends the draft: %p', async (_, diagnostic, ends) => {
  const failure = new BrowserEngineFailure(
    'Card outside the offer',
    diagnostic as BrowserEngineFailure['diagnostic'],
  )
  const next = engine('second', () => {
    throw failure
  })
  const error = await goOn(await halfway(), next).catch((caught: unknown) => caught)
  expect(error instanceof DraftEngineChanged).toBe(ends)
  expect(error === failure).toBe(!ends)
})

test('a checkpoint without a digest needs the engine that made it', async () => {
  const state = await halfway()
  delete state.recovery!.checkpoint.viewsDigest
  const other = engine('second')
  expect(await goOn(state, other).catch((error: unknown) => error)).toBeInstanceOf(
    DraftEngineChanged,
  )
  expect(other.limited).not.toHaveBeenCalled()
  const commit = await goOn(state, engine('first'))
  expect(commit.checkpoint.viewsDigest).toBeString()
})
