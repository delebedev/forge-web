import { afterEach, beforeEach, expect, it } from 'bun:test'
import { authStore } from '@shared/auth/auth'
import { CourseDocumentSchema, draftEventName, loadCourse } from '@shared/api/course-records'
import { courseRecordServer } from '@shared/api/course-records-test-server'
import { localStore } from '@shared/browser-storage'
import { installCardIndexForTest } from '@shared/cards/card-index'
import { testCardIndex } from '@shared/cards/card-index-test-fixtures'
import { z } from 'zod'
import { emptyCourse } from './course'
import { DraftStore } from './draft-store'
import { startLimitedRun } from './LimitedView'
import type { DraftRequest, LimitedEngine } from './limited-engine'

const EVENT = 'QuickDraft_FDN_20260223'
const PICKS_PER_DRAFT = 3
const originalFetch = globalThis.fetch

/** A draft whose packs depend only on lineup, seed and picks, like the worker's replay. */
function fakeEngine(catalogVersion = 'catalog-1') {
  const draftCalls: DraftRequest[] = []
  const pack = (request: DraftRequest) => {
    const roundSet = request.packSets?.[request.picks.length] ?? ''
    return [
      `a${request.seed}-${request.picks.length}${roundSet}`,
      `b${request.seed}-${request.picks.length}${roundSet}`,
    ]
  }
  const engine: LimitedEngine = {
    catalogVersion: async () => catalogVersion,
    draft: async (request) => {
      draftCalls.push(request)
      const complete = request.picks.length >= PICKS_PER_DRAFT
      return {
        packNumber: Math.min(request.picks.length, PICKS_PER_DRAFT - 1),
        pickNumber: 0,
        pack: complete ? [] : pack(request),
        recommendation: complete ? null : pack(request)[1],
        pool: request.picks,
        complete,
      }
    },
    completeDraft: async (request) => ({
      pool: request.picks,
      botDecks: [['Bot One', 'Bot One'], ['Bot Two']],
      suggestedDeck: [request.picks[1]!, 'Island'],
    }),
    sealed: async () => [],
    release: () => {},
  }
  return { engine, draftCalls }
}

let server: ReturnType<typeof courseRecordServer>

beforeEach(() => {
  installCardIndexForTest(testCardIndex([]))
  authStore.setAuthenticated({ id: 'player-1', name: 'Player' })
  server = courseRecordServer()
  globalThis.fetch = server.fetch
})

afterEach(() => {
  globalThis.fetch = originalFetch
  authStore.clear()
  installCardIndexForTest(null)
})

async function draftTwoPicks(store: DraftStore, set = 'FDN') {
  expect(await store.startDraft(set)).toBe(true)
  await store.pickCard(store.snapshot().pack[0]!.name)
  await store.pickCard(store.snapshot().pack[1]!.name)
}

it('saves the course after every pick and resumes the same picks in another browser', async () => {
  const first = new DraftStore(fakeEngine().engine)
  await draftTwoPicks(first)
  const saved = server.document(EVENT)
  expect(saved).toMatchObject({ revision: 3, kind: 'draft', set: 'FDN', phase: 'drafting' })
  expect(saved.picks).toHaveLength(2)

  const other = fakeEngine()
  const resumed = new DraftStore(other.engine)
  expect(await resumed.draftHistory()).toEqual({
    unfinished: ['FDN'],
    editable: [],
    recent: ['FDN'],
  })
  expect(await resumed.startDraft(['FDN', 'FDN', 'FDN'])).toBe(true)
  expect(other.draftCalls).toEqual([
    { set: 'FDN', seed: saved.seed, picks: saved.picks, catalogVersion: 'catalog-1' },
  ])
  expect(resumed.snapshot()).toMatchObject({ phase: 'drafting', sessionId: EVENT, poolSize: 2 })
  expect(resumed.snapshot().pack.map((card) => card.name)).toEqual(
    first.snapshot().pack.map((card) => card.name),
  )
})

it('resumes mixed packs in their saved order and keeps reordered packs separate', async () => {
  const packs = ['2ED', 'ARN', 'ATQ'] as const
  const first = new DraftStore(fakeEngine().engine)
  expect(await first.startDraft([...packs])).toBe(true)
  await first.pickCard(first.snapshot().pack[0]!.name)
  const saved = server.document(draftEventName([...packs]))
  const other = fakeEngine()
  const resumed = new DraftStore(other.engine)
  expect((await resumed.draftHistory()).unfinished).toEqual(['2ED_ARN_ATQ'])
  expect(await resumed.startDraft([...packs])).toBe(true)
  expect(other.draftCalls).toEqual([
    {
      set: '2ED',
      packSets: [...packs],
      seed: saved.seed,
      picks: saved.picks,
      catalogVersion: 'catalog-1',
    },
  ])
  expect(resumed.snapshot().packSets).toEqual([...packs])
  expect(await resumed.startDraft(['2ED', 'ATQ', 'ARN'])).toBe(true)
  expect(other.draftCalls.at(-1)).toMatchObject({ packSets: ['2ED', 'ATQ', 'ARN'], picks: [] })
  expect(server.document(draftEventName([...packs])).picks).toEqual(saved.picks)
})

it('resumes the exact guest pack after an older tab saves an unrelated draft', async () => {
  authStore.clear()
  const key = 'forge:courses'
  localStore.removeItem(key)
  try {
    const packs: [string, string, string] = ['2ED', 'ARN', 'ATQ']
    const mixedEvent = draftEventName(packs)
    const legacy = new DraftStore(fakeEngine().engine)
    expect(await legacy.startDraft('FDN')).toBe(true)
    const mixed = new DraftStore(fakeEngine().engine)
    expect(await mixed.startDraft(packs)).toBe(true)
    await mixed.pickCard(mixed.snapshot().pack[0]!.name)
    const saved = (await loadCourse(mixedEvent))!
    const position = mixed.snapshot()

    // Old pages parse and rewrite the entire guest course list on each pick.
    const oldCourse = z.object({
      eventName: z.string(),
      revision: z.number(),
      document: CourseDocumentSchema.omit({ packSets: true }),
    })
    const all = oldCourse.array().parse(JSON.parse(localStore.getItem(key)!))
    const unrelated = all.find(({ eventName }) => eventName === EVENT)!
    unrelated.revision++
    unrelated.document.picks.push(legacy.snapshot().pack[0]!.name)
    localStore.setItem(key, JSON.stringify(all))
    const rewritten = all.find(({ eventName }) => eventName === mixedEvent)!
    expect(rewritten.revision).toBe(saved.revision)
    expect(rewritten.document.picks).toEqual(saved.document.picks)
    expect(rewritten.document).not.toHaveProperty('packSets')

    const engine = fakeEngine()
    const reopened = new DraftStore(engine.engine)
    expect((await reopened.draftHistory()).unfinished).toContain('2ED_ARN_ATQ')
    expect(await reopened.startDraft(packs)).toBe(true)
    expect(engine.draftCalls).toEqual([
      {
        set: '2ED',
        packSets: packs,
        seed: saved.document.seed!,
        picks: saved.document.picks,
        catalogVersion: 'catalog-1',
      },
    ])
    expect(reopened.snapshot()).toMatchObject({
      round: position.round,
      pick: position.pick,
      pack: position.pack,
      pool: position.pool,
    })
    expect(await loadCourse(mixedEvent)).toEqual(saved)

    const updated = fakeEngine('catalog-2')
    const interrupted = new DraftStore(updated.engine)
    expect(await interrupted.startDraft(packs)).toBe(true)
    expect(interrupted.snapshot().phase).toBe('interrupted')
    await interrupted.restartInterruptedDraft()
    expect(updated.draftCalls[0]).toMatchObject({ set: '2ED', packSets: packs, picks: [] })
  } finally {
    localStore.removeItem(key)
  }
})

it('a completed draft saves its pool and bot decks, and the deck launches against the pod', async () => {
  const store = new DraftStore(fakeEngine().engine)
  await draftTwoPicks(store)
  await store.pickCard(store.snapshot().pack[0]!.name)
  expect(store.snapshot().phase).toBe('deck_build')
  expect(server.document(EVENT)).toMatchObject({
    phase: 'deck_build',
    botDecks: [['Bot One', 'Bot One'], ['Bot Two']],
  })

  await store.submitDeck(['Forest', 'Forest', 'Bear'], ['Elk'])
  expect(server.document(EVENT)).toMatchObject({
    phase: 'games',
    deck: {
      mainDeck: [
        { cardName: 'Forest', quantity: 2 },
        { cardName: 'Bear', quantity: 1 },
      ],
      sideboard: [{ cardName: 'Elk', quantity: 1 }],
    },
  })
  expect(await store.draftHistory()).toEqual({ unfinished: [], editable: ['FDN'], recent: ['FDN'] })
  expect(store.snapshot().matchLaunch).toEqual({
    seat1Deck: '[Deck]\n2 Forest\n1 Bear\n[Sideboard]\n1 Elk',
    seat2Deck: '[Deck]\n2 Bot One',
    courseEvent: EVENT,
    courseSeed: server.document(EVENT).seed,
    courseGame: 0,
  })
})

it('discarding during a pick deletes the course after the pick saves', async () => {
  const { engine } = fakeEngine()
  const store = new DraftStore(engine)
  expect(await store.startDraft('FDN')).toBe(true)
  let release!: () => void
  const gate = new Promise<void>((resolve) => (release = resolve))
  const draft = engine.draft
  engine.draft = async (request) => {
    await gate
    return draft(request)
  }
  const pick = store.pickCard(store.snapshot().pack[0]!.name)
  const discard = store.discardDraft()
  release()
  await Promise.all([pick, discard])
  const writes = server.requests.filter((request) => !request.startsWith('GET'))
  expect(writes.slice(-2)).toEqual([
    `PUT /api/course-records/${EVENT}`,
    `DELETE /api/course-records/${EVENT}`,
  ])
  expect(server.document(EVENT)).toBeUndefined()
  expect(store.snapshot().phase).toBe('idle')
})

it('deck editing refuses a draft still picking', async () => {
  const store = new DraftStore(fakeEngine().engine)
  expect(await store.startDraft('FDN')).toBe(true)
  const picking = new DraftStore(fakeEngine().engine)
  const course = { eventName: EVENT, revision: 1, document: server.document(EVENT) }
  const refused = await picking.editCourse(course).then(
    () => null,
    (error: Error) => error.message,
  )
  expect(refused).toContain('still picking')
  expect(picking.snapshot().phase).toBe('idle')
})

it('a deck cannot be submitted into a draft still picking', async () => {
  const store = new DraftStore(fakeEngine().engine)
  expect(await store.startDraft('FDN')).toBe(true)
  const before = server.document(EVENT)
  await store.submitDeck(['Bear'], [])
  expect(store.snapshot().error).toContain('still picking')
  expect(store.snapshot().matchLaunch).toBeNull()
  expect(server.document(EVENT)).toEqual(before)
})

it('a draft in another set keeps the active pool of the first set', async () => {
  const first = new DraftStore(fakeEngine().engine)
  await draftTwoPicks(first)
  const saved = server.document(EVENT)

  const other = new DraftStore(fakeEngine().engine)
  expect(await other.startDraft('NEO')).toBe(true)
  await other.pickCard(other.snapshot().pack[0]!.name)
  expect(server.document('QuickDraft_NEO_20260223')).toMatchObject({
    set: 'NEO',
    phase: 'drafting',
  })
  expect(server.document(EVENT)).toEqual(saved)

  const resumed = new DraftStore(fakeEngine().engine)
  expect(await resumed.startDraft('FDN')).toBe(true)
  expect(resumed.snapshot()).toMatchObject({ phase: 'drafting', sessionId: EVENT, poolSize: 2 })
})

it('a draft another window starts first opens instead of failing', async () => {
  const { engine } = fakeEngine()
  const draft = engine.draft
  let raced = false
  engine.draft = async (request) => {
    if (!raced) {
      raced = true
      server.put(EVENT, { ...emptyCourse('draft', 'FDN', 7, 'catalog-1'), picks: ['a7-0'] })
    }
    return draft(request)
  }
  const store = new DraftStore(engine)
  expect(await store.startDraft('FDN')).toBe(true)
  expect(store.snapshot()).toMatchObject({ phase: 'drafting', poolSize: 1 })
  expect(store.snapshot().pool.map((card) => card.name)).toEqual(['a7-0'])
  expect(store.snapshot().error).toBe(
    'This course changed in another window. It has been reloaded.',
  )
  expect(server.document(EVENT)).toMatchObject({ revision: 1, seed: 7 })
})

it('a stale pick reloads the pick another window saved and continues from it', async () => {
  const store = new DraftStore(fakeEngine().engine)
  expect(await store.startDraft('FDN')).toBe(true)
  await store.pickCard(store.snapshot().pack[0]!.name)
  const other = new DraftStore(fakeEngine().engine)
  expect(await other.startDraft('FDN')).toBe(true)
  const otherPick = other.snapshot().pack[1]!.name
  await other.pickCard(otherPick)
  const theirs = server.document(EVENT)

  await store.pickCard(store.snapshot().pack[0]!.name)
  expect(server.document(EVENT)).toEqual(theirs)
  expect(store.snapshot().pool.map((card) => card.name)).toEqual(theirs.picks)
  expect(store.snapshot().pool.map((card) => card.name)).toContain(otherPick)
  expect(store.snapshot().error).toBe(
    'This course changed in another window. It has been reloaded.',
  )

  await store.pickCard(store.snapshot().pack[0]!.name)
  expect(server.document(EVENT)).toMatchObject({ revision: theirs.revision + 1 })
  expect(server.document(EVENT).picks).toEqual([...theirs.picks, expect.any(String)])
})

it('an interrupted draft restarts its own set on the current catalog', async () => {
  const set = 'NEO'
  const event = draftEventName(set)
  await draftTwoPicks(new DraftStore(fakeEngine('catalog-1').engine), set)
  const updated = fakeEngine('catalog-2')
  const store = new DraftStore(updated.engine)
  expect(await store.startDraft(set)).toBe(true)
  expect(store.snapshot()).toMatchObject({ phase: 'interrupted', set, poolSize: 2, pack: [] })
  expect(updated.draftCalls).toEqual([])
  await store.pickCard('anything')
  expect(server.document(event).picks).toHaveLength(2)

  await store.restartInterruptedDraft()
  expect(store.snapshot()).toMatchObject({ phase: 'drafting', set, poolSize: 0 })
  expect(server.document(event)).toMatchObject({
    revision: 1,
    catalogVersion: 'catalog-2',
    picks: [],
  })
  expect(updated.draftCalls).toEqual([
    { set, seed: server.document(event).seed, picks: [], catalogVersion: 'catalog-2' },
  ])
})

it('a migrated course without a seed opens at deck building and plays its games', async () => {
  server.put(EVENT, {
    kind: 'draft',
    set: 'FDN',
    seed: null,
    picks: [],
    catalogVersion: null,
    pool: ['Bear', 'Elk'],
    deck: { mainDeck: [{ cardName: 'Bear', quantity: 40 }], sideboard: [] },
    botDecks: [['Bot One'], ['Bot Two']],
    wins: 1,
    losses: 0,
    phase: 'games',
  })
  const { engine, draftCalls } = fakeEngine()
  const store = new DraftStore(engine)
  expect(await store.startDraft('FDN')).toBe(true)
  expect(store.snapshot()).toMatchObject({ phase: 'deck_build', poolSize: 2 })
  expect(draftCalls).toEqual([])
  await store.submitDeck(['Bear'], [])
  expect(store.snapshot().matchLaunch).toMatchObject({
    seat2Deck: '[Deck]\n1 Bot Two',
    courseGame: 1,
  })
})

it('a finished course is replaced by a new draft', async () => {
  server.put(
    EVENT,
    {
      kind: 'draft',
      set: 'FDN',
      seed: null,
      picks: [],
      catalogVersion: null,
      pool: [],
      deck: null,
      botDecks: [],
      wins: 7,
      losses: 1,
      phase: 'finished',
    },
    4,
  )
  const store = new DraftStore(fakeEngine().engine)
  expect(await store.startDraft('FDN')).toBe(true)
  expect(store.snapshot().phase).toBe('drafting')
  expect(server.document(EVENT)).toMatchObject({ revision: 5, phase: 'drafting', wins: 0 })
})

it('persists side picks and the Forge suggestion across draft and build reloads', async () => {
  const store = new DraftStore(fakeEngine().engine)
  await store.startDraft('FDN')
  const first = store.snapshot()
  expect(first.recommendation).toBe(first.pack[1]!.name)
  await store.pickCard(first.recommendation!, true)
  const resumed = new DraftStore(fakeEngine().engine)
  await resumed.startDraft('FDN')
  expect(resumed.snapshot().sidePicks).toEqual([first.recommendation!])
  const second = resumed.snapshot().recommendation!
  await resumed.pickCard(second)
  await resumed.pickCard(resumed.snapshot().recommendation!)
  const builder = new DraftStore(fakeEngine().engine)
  await builder.startDraft('FDN')
  expect(builder.snapshot()).toMatchObject({
    phase: 'deck_build',
    set: 'FDN',
    suggestedDeck: [second, 'Island'],
    sidePicks: [first.recommendation!],
  })
})

it('loads the session recorder once, when a draft starts', async () => {
  const scripts: unknown[] = []
  const restore = ['window', 'document'].map(
    (name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const,
  )
  const production = process.env['PROD']
  process.env['PROD'] = 'true'
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      location: {
        href: 'https://forgeweb.app/play/limited',
        hostname: 'forgeweb.app',
        pathname: '/play/limited',
      },
      // Outside the sample.
      sessionStorage: { getItem: () => 'false', setItem: () => {} },
    },
  })
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {
      getElementById: () => null,
      querySelector: () => null,
      createElement: () => ({ dataset: {} }),
      head: { append: (script: unknown) => scripts.push(script) },
    },
  })
  try {
    await startLimitedRun(Promise.resolve(false))
    expect(scripts).toHaveLength(0)
    const store = new DraftStore(fakeEngine().engine)
    await startLimitedRun(store.startDraft('FDN'))
    await startLimitedRun(store.startDraft('FDN'))
    expect(scripts).toHaveLength(1)
  } finally {
    if (production === undefined) {
      delete process.env['PROD']
    } else {
      process.env['PROD'] = production
    }
    for (const [name, descriptor] of restore) {
      if (descriptor) {
        Object.defineProperty(globalThis, name, descriptor)
      } else {
        Reflect.deleteProperty(globalThis, name)
      }
    }
  }
})
