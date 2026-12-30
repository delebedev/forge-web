import { afterEach, beforeEach, expect, it } from 'bun:test'
import {
  CourseConflict,
  CourseDocumentSchema,
  deleteCourse,
  listCourses,
  loadCourse,
  recordCourseResult,
  saveCourse,
} from './course-records'
import { courseRecordServer } from './course-records-test-server'
import { authStore } from '@shared/auth/auth'
import { localStore } from '@shared/browser-storage'

const EVENT = 'Sealed_FDN_20260307'
const originalFetch = globalThis.fetch
let server: ReturnType<typeof courseRecordServer>

const course = (wins: number, losses: number) => ({
  kind: 'sealed',
  set: 'FDN',
  seed: 1,
  picks: [],
  catalogVersion: 'catalog-1',
  pool: ['Bear'],
  deck: { mainDeck: [{ cardName: 'Bear', quantity: 40 }], sideboard: [] },
  botDecks: [],
  wins,
  losses,
  phase: 'games',
})

beforeEach(() => {
  authStore.setAuthenticated({ id: 'player-1', name: 'Test Player' })
  server = courseRecordServer()
  globalThis.fetch = server.fetch
})

afterEach(() => {
  authStore.clear()
  globalThis.fetch = originalFetch
})

it('records a game once, however often it is reported', async () => {
  server.put(EVENT, course(1, 0))
  expect(await recordCourseResult(EVENT, 1, 1, true)).toEqual({ wins: 2, losses: 0 })
  expect(await recordCourseResult(EVENT, 1, 1, true)).toEqual({ wins: 2, losses: 0 })
  expect(server.document(EVENT)).toMatchObject({ revision: 2, wins: 2, losses: 0, phase: 'games' })
})

it('a course read under one account cannot save or delete under another', async () => {
  server.put(EVENT, course(0, 0))
  const previous = (await loadCourse(EVENT))!
  authStore.setAuthenticated({ id: 'player-2', name: 'Other player' })
  const save = await saveCourse(previous).catch((error: unknown) => error)
  const removal = await deleteCourse(previous).catch((error: unknown) => error)
  expect(save).toBeInstanceOf(Error)
  expect(removal).toBeInstanceOf(Error)
  expect(server.requests).toEqual([`GET /api/course-records/${EVENT}`])
})

it('a result from an earlier run of the event does not advance the new course', async () => {
  server.put(EVENT, { ...course(0, 0), seed: 2 })
  const refused = await recordCourseResult(EVENT, 1, 0, false).then(
    () => null,
    (error: Error) => error.message,
  )
  expect(refused).toContain('A new course replaced')
  expect(server.document(EVENT)).toMatchObject({ revision: 1, wins: 0, losses: 0 })
})

it('a repeat report with a different outcome is refused', async () => {
  server.put(EVENT, course(0, 0))
  expect(await recordCourseResult(EVENT, 1, 0, true)).toEqual({ wins: 1, losses: 0 })
  const refused = await recordCourseResult(EVENT, 1, 0, false).then(
    () => null,
    (error: Error) => error.message,
  )
  expect(refused).toContain('already saved as a win')
  expect(server.document(EVENT)).toMatchObject({ revision: 2, wins: 1, losses: 0 })
})

it('an unreadable course is reported and never replaced', async () => {
  server.put(EVENT, { ...course(0, 0), phase: 'sideboarding' })
  const refused = await loadCourse(EVENT).then(
    () => null,
    (error: Error) => error.message,
  )
  expect(refused).toContain('newer version')
})

it('only recovers a canonical mixed key that agrees with the draft document', async () => {
  const draft = { ...course(0, 0), kind: 'draft', set: '2ED', phase: 'drafting' }
  server.put('QuickDraft_2ED_ARN_ARN_20260223', draft, 4)
  server.put('QuickDraft_2ED_20260223', draft)
  server.put(EVENT, course(0, 0))
  const bad = [
    ['QuickDraft_2ED_ARN_ATQ_20260223', { ...draft, packSets: ['2ED', 'ATQ', 'ARN'] }],
    ['QuickDraft_ATQ_ARN_2ED_20260223', draft],
    ['QuickDraft_2ED__ATQ_20260223', draft],
    ['QuickDraft_2ED_ARN_ATQ_EXTRA_20260223', draft],
    ['QuickDraft_2ED_ARN_ATQ_20260224', draft],
    ['QuickDraft_2ED_2ED_2ED_20260223', draft],
  ] as const
  for (const [eventName, document] of bad) {
    server.put(eventName, document)
    expect(await loadCourse(eventName).catch((error: Error) => error.message)).toContain(
      'newer version',
    )
  }
  expect((await listCourses()).map((c) => [c.eventName, c.document.packSets])).toEqual([
    ['QuickDraft_2ED_ARN_ARN_20260223', ['2ED', 'ARN', 'ARN']],
    ['QuickDraft_2ED_20260223', undefined],
    [EVENT, undefined],
  ])
  expect(await loadCourse('QuickDraft_2ED_ARN_ARN_20260223')).toMatchObject({
    revision: 4,
    document: { packSets: ['2ED', 'ARN', 'ARN'] },
  })
})

it('keeps a conflicting guest course intact when another course is saved', async () => {
  authStore.clear()
  const key = 'forge:courses'
  const conflicting = {
    eventName: 'QuickDraft_2ED_ARN_ATQ_20260223',
    revision: 3,
    document: { ...course(0, 0), kind: 'draft', set: '2ED', packSets: ['2ED', 'ATQ', 'ARN'] },
  }
  localStore.setItem(key, JSON.stringify([conflicting]))
  try {
    expect(
      await loadCourse(conflicting.eventName).catch((error: Error) => error.message),
    ).toContain('newer version')
    expect(await listCourses()).toEqual([])
    const document = CourseDocumentSchema.parse(course(0, 0))
    await saveCourse({ eventName: EVENT, revision: 0, document })
    expect(JSON.parse(localStore.getItem(key)!)).toContainEqual(conflicting)
  } finally {
    localStore.removeItem(key)
  }
})

it('a delete against a changed course conflicts and keeps it', async () => {
  server.put(EVENT, course(0, 0), 2)
  const refused = await deleteCourse({ eventName: EVENT, revision: 1 }).then(
    () => null,
    (error: unknown) => error,
  )
  expect(refused).toBeInstanceOf(CourseConflict)
  expect(server.document(EVENT)).toMatchObject({ revision: 2 })
  await deleteCourse({ eventName: EVENT, revision: 2 })
  expect(server.document(EVENT)).toBeUndefined()
})

it('the third loss finishes the course', async () => {
  server.put(EVENT, course(2, 2))
  expect(await recordCourseResult(EVENT, 1, 4, false)).toEqual({ wins: 2, losses: 3 })
  expect(server.document(EVENT)).toMatchObject({ phase: 'finished' })
})

it('a stale save reloads the course and records the result on it', async () => {
  server.put(EVENT, course(0, 0))
  server.conflictOnce()
  expect(await recordCourseResult(EVENT, 1, 0, false)).toEqual({ wins: 0, losses: 1 })
  expect(server.document(EVENT)).toMatchObject({ revision: 2, losses: 1 })
})

it('a signed-out player keeps a course in this browser and never asks the server', async () => {
  authStore.clear()
  globalThis.fetch = (async () => {
    throw new Error('no request expected')
  }) as unknown as typeof fetch
  const document = CourseDocumentSchema.parse(course(0, 0))
  const saved = await saveCourse({ eventName: EVENT, revision: 0, document })
  expect(await recordCourseResult(EVENT, 1, 0, true)).toEqual({ wins: 1, losses: 0 })
  const refused = await saveCourse({ ...saved }).then(
    () => null,
    (error: unknown) => error,
  )
  expect(refused).toBeInstanceOf(CourseConflict)
  await deleteCourse((await loadCourse(EVENT))!)
  expect(await loadCourse(EVENT)).toBeNull()
})
