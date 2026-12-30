import { afterEach, beforeEach, expect, it, spyOn } from 'bun:test'
import * as reporting from '@shared/observability/reporting'
import { authStore } from '@shared/auth/auth'
import { courseRecordServer } from '@shared/api/course-records-test-server'
import {
  CourseConflict,
  deleteCourse,
  loadCourse,
  recordCourseResult,
  saveCourse,
} from '@shared/api/course-records'
import { localStore } from '@shared/browser-storage'
import { installCardIndexForTest } from '@shared/cards/card-index'
import { testCardIndex } from '@shared/cards/card-index-test-fixtures'
import type { LimitedEngine } from './limited-engine'
import { SealedStore } from './sealed-store'
import { CourseEditor } from './course-build'

const EVENT = 'Sealed_FDN_20260307'
const originalFetch = globalThis.fetch
const engine: LimitedEngine = {
  catalogVersion: async () => 'catalog-1',
  draft: async () => {
    throw new Error('not a draft')
  },
  completeDraft: async () => {
    throw new Error('not a draft')
  },
  sealed: async () => ['Bear', 'Elk'],
  release: () => {},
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

it('a deck that saves after the player left does not reopen the course', async () => {
  const store = new SealedStore(engine)
  expect(await store.startSealed('FDN')).toBe(true)
  let release!: () => void
  const gate = new Promise<void>((resolve) => (release = resolve))
  globalThis.fetch = (async (input, init) => {
    await gate
    return server.fetch(input, init)
  }) as typeof fetch
  const submit = store.submitDeck(['Bear'], [])
  store.reset()
  release()
  await submit
  expect(store.snapshot()).toMatchObject({ phase: 'idle', eventName: null, matchLaunch: null })
  expect(server.document(EVENT)).toMatchObject({ phase: 'games' })
})

it('a second submit while the deck saves is ignored', async () => {
  const store = new SealedStore(engine)
  expect(await store.startSealed('FDN')).toBe(true)
  let release!: () => void
  const gate = new Promise<void>((resolve) => (release = resolve))
  const puts: string[] = []
  globalThis.fetch = (async (input, init) => {
    if (init?.method === 'PUT') {
      puts.push(String(input))
      await gate
    }
    return server.fetch(input, init)
  }) as typeof fetch
  const first = store.submitDeck(['Bear'], [])
  await Promise.resolve()
  expect(store.snapshot().submitting).toBe(true)
  await store.submitDeck(['Bear'], [])
  release()
  await first
  expect(puts).toHaveLength(1)
  expect(store.snapshot()).toMatchObject({ phase: 'playing', submitting: false, error: null })
})

it('a stale deck against a course another window finished shows it finished', async () => {
  const store = new SealedStore(engine)
  expect(await store.startSealed('FDN')).toBe(true)
  server.put(EVENT, { ...server.document(EVENT), losses: 3, phase: 'finished' }, 2)
  await store.submitDeck(['Bear'], [])
  expect(store.snapshot()).toMatchObject({ phase: 'finished', matchLaunch: null })
  expect(server.document(EVENT)).toMatchObject({ phase: 'finished', deck: null })
})

it('a stale deck reloads the course another window saved', async () => {
  const store = new SealedStore(engine)
  expect(await store.startSealed('FDN')).toBe(true)
  server.put(EVENT, { ...server.document(EVENT), pool: ['Bear', 'Elk', 'Wolf'] }, 2)
  await store.submitDeck(['Bear'], [])
  expect(store.snapshot()).toMatchObject({
    phase: 'deck_build',
    error: 'This course changed in another window. It has been reloaded.',
  })
  expect(store.snapshot().pool.map((card) => card.name)).toEqual(['Bear', 'Elk', 'Wolf'])
  await store.submitDeck(['Bear'], [])
  expect(server.document(EVENT)).toMatchObject({ revision: 3, phase: 'games' })
})

it('a failed reload says so and keeps the builder for a retry', async () => {
  const store = new SealedStore(engine)
  expect(await store.startSealed('FDN')).toBe(true)
  server.conflictOnce()
  globalThis.fetch = (async (input, init) =>
    (init?.method ?? 'GET') === 'GET'
      ? new Response(null, { status: 503 })
      : server.fetch(input, init)) as typeof fetch
  const report = spyOn(reporting, 'reportDiagnostic').mockImplementation(() => {})
  try {
    await store.submitDeck(['Bear'], [])
  } finally {
    report.mockRestore()
  }
  expect(store.snapshot().phase).toBe('deck_build')
  expect(store.snapshot().error).toBe(
    'This course changed in another window. Reloading it failed: The course could not be loaded (503).',
  )
})

const build = (quantity: number) => ({
  mainDeck: [
    { cardName: 'Bear', quantity: 1, printing: { setCode: 'FDN', collectorNumber: '3' } },
    { cardName: 'Forest', quantity },
  ],
  sideboard: [{ cardName: 'Elk', quantity: 1 }],
})

it('leaving and reopening resumes the unsubmitted edit, including its sideboard and printing', async () => {
  const store = new SealedStore(engine)
  await store.startSealed('FDN')
  await store.saveBuild?.(build(3))
  store.reset()
  const reopened = new SealedStore(engine)
  await reopened.tryResume()
  expect(reopened.snapshot().build).toEqual(build(3))
  expect(reopened.snapshot().matchLaunch).toBeNull()
  expect(server.document(EVENT)).toMatchObject({ phase: 'deck_build', deck: null })
})

it('quick edits survive a page reopen and a delayed response without submitting the deck', async () => {
  const store = new SealedStore(engine)
  await store.startSealed('FDN')
  const firstSend = Promise.withResolvers<void>()
  const firstSaved = Promise.withResolvers<void>()
  const firstReply = Promise.withResolvers<void>()
  const firstReturned = Promise.withResolvers<void>()
  const latestSaved = Promise.withResolvers<void>()
  let puts = 0
  globalThis.fetch = (async (input, init) => {
    if (init?.method !== 'PUT') {
      return server.fetch(input, init)
    }
    if (++puts === 1) {
      await firstSend.promise
      const response = await server.fetch(input, init)
      firstSaved.resolve()
      await firstReply.promise
      firstReturned.resolve()
      return response
    }
    await firstSaved.promise
    const response = await server.fetch(input, init)
    if (response.ok && server.document(EVENT)?.deckInProgress?.build.mainDeck[1]?.quantity === 4) {
      latestSaved.resolve()
    }
    return response
  }) as typeof fetch
  await store.saveBuild?.(build(2))
  await store.saveBuild?.(build(4))
  store.reset()
  const reopened = new SealedStore(engine)
  try {
    await reopened.tryResume()
    expect(reopened.snapshot().build).toEqual(build(4))
    firstSend.resolve()
    await latestSaved.promise
    firstReply.resolve()
    await firstReturned.promise
    expect((await loadCourse(EVENT))?.document.deckInProgress?.build).toEqual(build(4))
    expect(reopened.snapshot().error).toBeNull()
    expect(server.document(EVENT)).toMatchObject({
      deckInProgress: { build: build(4) },
      phase: 'deck_build',
      deck: null,
    })
  } finally {
    firstSend.resolve()
    firstReply.resolve()
  }
})

for (const priorEdit of [null, { id: 'prior', writer: 'elsewhere', version: 1, build: build(2) }]) {
  it(`a result from another tab keeps the current edit ${priorEdit ? 'over an earlier edit' : 'after submission'}`, async () => {
    const store = new SealedStore(engine)
    await store.startSealed('FDN')
    await store.submitDeck(['Bear'], [])
    const submitted = (await loadCourse(EVENT))!
    server.put(EVENT, { ...submitted.document, deckInProgress: priorEdit }, submitted.revision)
    const opened = (await loadCourse(EVENT))!
    const editor = new CourseEditor(opened, () => {})

    await recordCourseResult(EVENT, opened.document.seed, 0, true)
    await editor.save(build(6))
    const saved = await editor.current()
    expect(saved.document).toMatchObject({
      deck: opened.document.deck,
      deckInProgress: { build: build(6) },
      phase: 'games',
      wins: 1,
    })
    const reopened = new SealedStore(engine)
    await reopened.editCourse((await loadCourse(EVENT))!)
    expect(reopened.snapshot().build).toEqual(build(6))
  })
}

it('a synced edit cleared by a submission elsewhere stays cleared after a result', async () => {
  const store = new SealedStore(engine)
  await store.startSealed('FDN')
  await store.submitDeck(['Bear'], [])
  const opened = (await loadCourse(EVENT))!
  const editor = new CourseEditor(opened, () => {})
  await editor.save(build(6))
  const synced = await editor.current()
  expect(synced.document.deckInProgress?.build).toEqual(build(6))

  // Another browser submitted the original deck without the in-progress changes.
  await saveCourse({ ...synced, document: { ...synced.document, deckInProgress: null } })
  await recordCourseResult(EVENT, synced.document.seed, 0, true)
  const reopened = new SealedStore(engine)
  await reopened.editCourse((await loadCourse(EVENT))!)
  expect(reopened.snapshot().build).toEqual({
    mainDeck: [{ cardName: 'Bear', quantity: 1 }],
    sideboard: [],
  })
  expect((await loadCourse(EVENT))!.document).toMatchObject({ deckInProgress: null, wins: 1 })
})

it('saving an edit keeps the submitted deck and never queues the next match', async () => {
  const store = new SealedStore(engine)
  await store.startSealed('FDN')
  await store.submitDeck(['Bear'], ['Elk'])
  const submitted = (await loadCourse(EVENT))!
  expect(submitted.document.phase).toBe('games')
  await store.editCourse(submitted)
  await store.saveBuild?.(build(39))
  const reopened = new SealedStore(engine)
  await reopened.editCourse((await loadCourse(EVENT))!)
  expect(reopened.snapshot()).toMatchObject({ build: build(39), matchLaunch: null })
  expect(server.document(EVENT)).toMatchObject({
    phase: 'games',
    deck: submitted.document.deck,
    deckInProgress: { build: build(39) },
  })
})

it('a stale tab cannot replace a newer edit or submit it as its own', async () => {
  const left = new SealedStore(engine)
  const right = new SealedStore(engine)
  await left.startSealed('FDN')
  await right.tryResume()
  await left.saveBuild?.(build(3))
  expect(await right.saveBuild?.(build(7))).toBe(false)
  await right.submitDeck(['Bear'], [])
  const reopened = new SealedStore(engine)
  await reopened.tryResume()
  expect(reopened.snapshot().build).toEqual(build(3))
  expect(server.document(EVENT)).toMatchObject({ phase: 'deck_build', deck: null })
})

it('another browser starts a separate edit sequence from an account snapshot', async () => {
  const store = new SealedStore(engine)
  await store.startSealed('FDN')
  const opened = (await loadCourse(EVENT))!
  server.put(
    EVENT,
    {
      ...opened.document,
      deckInProgress: { id: 'previous', writer: 'other-browser', version: 7, build: build(2) },
    },
    2,
  )
  const reopened = new SealedStore(engine)
  await reopened.tryResume()
  await reopened.saveBuild?.(build(4))
  const current = (await loadCourse(EVENT))!.document.deckInProgress
  expect(current).toMatchObject({ version: 1, build: build(4) })
  expect(current?.writer).not.toBe('other-browser')
})

it('a deleted guest pool cannot be restored by an older revision over its replacement', async () => {
  authStore.clear()
  const set = 'GUEST'
  const event = `Sealed_${set}_20260307`
  const tombstone = `forge:course-deleted:${event}`
  localStore.removeItem('forge:courses')
  try {
    const store = new SealedStore(engine)
    await store.startSealed(set)
    const stale = (await loadCourse(event))!
    await deleteCourse(stale)
    const replacement = await saveCourse({
      ...stale,
      revision: 0,
      document: { ...stale.document, pool: ['Wolf'] },
    })
    expect(replacement.revision).toBeGreaterThan(stale.revision)
    expect(await saveCourse(stale).catch((error: unknown) => error)).toBeInstanceOf(CourseConflict)
    expect((await loadCourse(event))!.document.pool).toEqual(['Wolf'])
  } finally {
    localStore.removeItem('forge:courses')
    localStore.removeItem(tombstone)
  }
})

it('a failed deck save leaves the pool and the latest edit available', async () => {
  const store = new SealedStore(engine)
  await store.startSealed('FDN')
  globalThis.fetch = (async (input, init) =>
    init?.method === 'PUT'
      ? new Response(null, { status: 503 })
      : server.fetch(input, init)) as typeof fetch
  const report = spyOn(reporting, 'reportDiagnostic').mockImplementation(() => {})
  try {
    await store.saveBuild?.(build(5))
    const reopened = new SealedStore(engine)
    await reopened.editCourse((await loadCourse(EVENT))!)
    expect(reopened.snapshot().build).toEqual(build(5))
    expect(reopened.snapshot().pool.map((card) => card.name)).toEqual(['Bear', 'Elk'])
    expect(server.document(EVENT)).toMatchObject({ phase: 'deck_build', deck: null })
  } finally {
    report.mockRestore()
  }
})

it('a failed initial pool write can reopen the same boosters and retry', async () => {
  const store = new SealedStore(engine)
  globalThis.fetch = (async (input, init) =>
    init?.method === 'PUT'
      ? new Response(null, { status: 503 })
      : server.fetch(input, init)) as typeof fetch
  const report = spyOn(reporting, 'reportDiagnostic').mockImplementation(() => {})
  try {
    expect(await store.startSealed('FDN')).toBe(true)
    const sealed = await loadCourse(EVENT)
    expect(sealed?.document.pool).toEqual(['Bear', 'Elk'])
    const reopened = new SealedStore(engine)
    await reopened.tryResume()
    expect(reopened.snapshot().pool.map((card) => card.name)).toEqual(['Bear', 'Elk'])
    globalThis.fetch = server.fetch
    await reopened.submitDeck(['Bear'], [])
    expect(server.document(EVENT)).toMatchObject({ seed: sealed?.document.seed, phase: 'games' })
  } finally {
    report.mockRestore()
  }
})
