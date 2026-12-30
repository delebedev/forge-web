import { afterEach, expect, test } from 'bun:test'
import { pack } from '@features/friends/pack'
import { CourseDocumentSchema, saveCourse } from '@shared/api/course-records'
import { courseRecordServer } from '@shared/api/course-records-test-server'
import { authStore } from '@shared/auth/auth'
import { localStore } from '@shared/browser-storage'
import { listTableLimitedCourses, tableCourseDeck } from './TableLimitedDeckTiles'

const fetchBefore = globalThis.fetch
const COURSES_KEY = 'forge:courses'
const draft = {
  kind: 'draft',
  set: 'FDN',
  seed: 1,
  picks: [],
  catalogVersion: 'catalog',
  pool: ['Shock', 'Shock', 'Forest'],
  deck: {
    mainDeck: [
      { cardName: 'Shock', quantity: 2 },
      { cardName: 'Mountain', quantity: 38 },
    ],
    sideboard: [{ cardName: 'Forest', quantity: 1 }],
  },
  botDecks: [],
  wins: 0,
  losses: 0,
  phase: 'games',
}

afterEach(() => {
  authStore.clear()
  globalThis.fetch = fetchBefore
  localStore.removeItem(COURSES_KEY)
})

test('a guest can bring their saved draft with both sections to the table', async () => {
  authStore.clear()
  const server = courseRecordServer()
  globalThis.fetch = server.fetch
  await saveCourse({
    eventName: 'QuickDraft_FDN_20260223',
    revision: 0,
    document: CourseDocumentSchema.parse(draft),
  })
  const before = localStore.getItem(COURSES_KEY)
  const decks = (await listTableLimitedCourses()).map((course) => tableCourseDeck(course))
  expect(decks).toHaveLength(1)
  expect(decks[0]?.stats.totalCards).toBe(40)
  expect(pack(decks[0]!)).toEqual({
    name: 'Draft · FDN',
    list: '[Deck]\n2 Shock\n38 Mountain\n[Sideboard]\n1 Forest',
  })
  expect(localStore.getItem(COURSES_KEY)).toBe(before)
  expect(server.requests).toEqual([])
})

test('a signed-in player can bring a finished Sealed deck and only sees courses with decks', async () => {
  authStore.setAuthenticated({ id: 'player-1', name: 'Player' })
  const server = courseRecordServer()
  globalThis.fetch = server.fetch
  server.put('QuickDraft_FDN_20260223', {
    ...draft,
    deck: null,
    phase: 'deck_build',
    deckInProgress: { id: 'edit', version: 1, writer: 'browser', build: draft.deck },
  })
  server.put('Sealed_FDN_20260307', { ...draft, kind: 'sealed', phase: 'finished', wins: 7 })

  const decks = (await listTableLimitedCourses()).map((course) => tableCourseDeck(course))
  expect(decks).toHaveLength(1)
  expect(decks[0]).toMatchObject({
    name: 'Sealed · FDN',
    format: 'Limited',
    sideboard: [{ name: 'Forest', quantity: 1 }],
    commandZone: [],
  })
  expect(server.requests).toEqual(['GET /api/course-records'])
})
