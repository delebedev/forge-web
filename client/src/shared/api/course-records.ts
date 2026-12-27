import { authStore } from '@shared/auth/auth'
import { localStore } from '@shared/browser-storage'
import { z } from 'zod'
import { apiFetch } from './client'
import { readJson } from './decoding'
import { CourseRecordSchema } from '@contract/wire-schemas'

export type DraftPackSets = [string, string, string]

/** Three copies of one set use the same course as earlier releases. */
export function draftSelectionKey(selection: string | DraftPackSets): string {
  if (typeof selection === 'string') {
    return selection
  }
  return selection.every((code) => code === selection[0]) ? selection[0] : selection.join('_')
}

export const draftEventName = (selection: string | DraftPackSets) =>
  `QuickDraft_${draftSelectionKey(selection)}_20260223`

const DeckRowSchema = z.object({ cardName: z.string(), quantity: z.number().int().positive() })

/**
 * The browser's limited course, saved whole on the server. A draft replays from
 * its lineup, seed and picks; a migrated course has no seed and starts at its deck.
 */
export const CourseDocumentSchema = z.object({
  kind: z.enum(['draft', 'sealed']),
  set: z.string(),
  packSets: z.tuple([z.string(), z.string(), z.string()]).optional(),
  seed: z.number().int().nullable(),
  picks: z.array(z.string()),
  sidePicks: z.array(z.string()).optional(),
  catalogVersion: z.string().nullable(),
  pool: z.array(z.string()),
  deck: z
    .object({ mainDeck: z.array(DeckRowSchema), sideboard: z.array(DeckRowSchema) })
    .nullable(),
  botDecks: z.array(z.array(z.string())),
  suggestedDeck: z.array(z.string()).optional(),
  wins: z.number().int().nonnegative(),
  losses: z.number().int().nonnegative(),
  /** Each recorded game's outcome in order; a migrated course starts without its earlier games. */
  results: z.array(z.enum(['win', 'loss'])).default([]),
  phase: z.enum(['drafting', 'deck_build', 'games', 'finished']),
})

export type CourseDocument = z.output<typeof CourseDocumentSchema>
export type CourseDeckRow = z.output<typeof DeckRowSchema>
export type Course = { eventName: string; revision: number; document: CourseDocument }

/** A course ends after this many wins or losses. */
export const COURSE_MAX_WINS = 7
export const COURSE_MAX_LOSSES = 3

/** Another window or browser saved the course since this one read it. */
export class CourseConflict extends Error {
  constructor() {
    super('This course changed in another window.')
  }
}

function restoreDraftLineup(eventName: string, document: CourseDocument): CourseDocument | null {
  if (document.kind !== 'draft') {
    return document
  }
  const parts = eventName.split('_')
  if (!document.packSets && !(parts[0] === 'QuickDraft' && parts.length > 3)) {
    return document
  }
  // An older guest tab can rewrite another course without knowing its lineup field.
  const [, first, second, third] = parts
  if (!first || !second || !third || first !== document.set) {
    return null
  }
  const packSets: DraftPackSets = [first, second, third]
  if (
    !packSets.every((code) => /^[A-Z0-9]+$/.test(code)) ||
    draftEventName(packSets) !== eventName ||
    document.packSets?.some((code, index) => code !== packSets[index])
  ) {
    return null
  }
  return { ...document, packSets }
}

type StoredCourse = Omit<Course, 'document'> & { document: unknown }

function decode(record: StoredCourse): Course | null {
  try {
    const raw = typeof record.document === 'string' ? JSON.parse(record.document) : record.document
    const parsed = CourseDocumentSchema.safeParse(raw)
    const document = parsed.success && restoreDraftLineup(record.eventName, parsed.data)
    return document ? { ...record, document } : null
  } catch {
    return null
  }
}

const readableCourses = (records: StoredCourse[]) =>
  records.map(decode).filter((course): course is Course => course != null)

function requireReadable(record: StoredCourse): Course {
  const course = decode(record)
  if (!course) {
    throw new Error(
      'This course was saved by a newer version of Forge Web. Reload the page to update.',
    )
  }
  return course
}

const local = () => !authStore.player?.id || authStore.guest
const key = 'forge:courses'

/** Keep unrelated records opaque when writing one guest course. */
function courses(): StoredCourse[] {
  return z
    .array(z.object({ eventName: z.string(), revision: z.number(), document: z.unknown() }))
    .parse(JSON.parse(localStore.getItem(key) ?? '[]'))
}
function updateLocal(
  { eventName, revision }: Pick<Course, 'eventName' | 'revision'>,
  document?: CourseDocument,
) {
  const all = courses()
  if ((all.find((c) => c.eventName === eventName)?.revision ?? 0) !== revision) {
    throw new CourseConflict()
  }
  const next = all.filter((c) => c.eventName !== eventName)
  if (document) {
    next.unshift({ eventName, revision: revision + 1, document })
  }
  localStore.setItem(key, JSON.stringify(next))
}

const path = (eventName: string) => `/api/course-records/${encodeURIComponent(eventName)}`

/** The account's readable courses; a document this release cannot read is skipped. */
export async function listCourses(): Promise<Course[]> {
  if (local()) {
    return readableCourses(courses())
  }
  const response = await apiFetch('/api/course-records')
  if (!response.ok) {
    throw new Error(`Saved courses could not be loaded (${response.status}).`)
  }
  return readableCourses(await readJson(response, CourseRecordSchema.array()))
}

/** The saved course, or null when there is none. A course this release cannot read is an error, so it is never replaced. */
export async function loadCourse(eventName: string): Promise<Course | null> {
  if (local()) {
    const record = courses().find((c) => c.eventName === eventName)
    return record ? requireReadable(record) : null
  }
  const response = await apiFetch(path(eventName))
  if (response.status === 404) {
    return null
  }
  if (!response.ok) {
    throw new Error(`The course could not be loaded (${response.status}).`)
  }
  return requireReadable(await readJson(response, CourseRecordSchema))
}

/** Saves against the revision the course was read at; revision 0 creates it. */
export async function saveCourse(course: Course): Promise<Course> {
  if (local()) {
    updateLocal(course, course.document)
    return { ...course, revision: course.revision + 1 }
  }
  const response = await apiFetch(path(course.eventName), {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      revision: course.revision,
      document: JSON.stringify(course.document),
    }),
  })
  if (response.status === 409) {
    throw new CourseConflict()
  }
  if (!response.ok) {
    throw new Error(`The course could not be saved (${response.status}).`)
  }
  const saved = await readJson(response, CourseRecordSchema)
  return { ...course, revision: saved.revision }
}

/** Deletes the course as it was read; a course changed since then conflicts and stays. */
export async function deleteCourse(course: Pick<Course, 'eventName' | 'revision'>): Promise<void> {
  if (local()) {
    return updateLocal(course)
  }
  const response = await apiFetch(`${path(course.eventName)}?revision=${course.revision}`, {
    method: 'DELETE',
  })
  if (response.status === 409) {
    throw new CourseConflict()
  }
  if (!response.ok && response.status !== 404) {
    throw new Error(`The course could not be deleted (${response.status}).`)
  }
}

/**
 * Records one game's result. `seed` names the course run the game launched
 * from, so a result never lands on a newer course of the same event. `game` is
 * the number of games the course had finished when this one launched, so a
 * repeated report of the same outcome saves nothing and a different outcome
 * for a recorded game is refused.
 */
export async function recordCourseResult(
  eventName: string,
  seed: number | null,
  game: number,
  won: boolean,
): Promise<{ wins: number; losses: number }> {
  for (let attempt = 0; ; attempt++) {
    const course = await loadCourse(eventName)
    if (!course) {
      throw new Error('This course no longer exists.')
    }
    const { document } = course
    if (document.seed !== seed) {
      throw new Error('A new course replaced the one this game was played for.')
    }
    const outcome = won ? 'win' : 'loss'
    const played = document.wins + document.losses
    if (played < game) {
      throw new Error('The saved course is missing earlier games.')
    }
    if (played > game) {
      // Earlier games of a migrated course have no recorded outcome to compare.
      const recorded = document.results[game - (played - document.results.length)]
      if (recorded != null && recorded !== outcome) {
        throw new Error(`This game's result was already saved as a ${recorded}.`)
      }
      return { wins: document.wins, losses: document.losses }
    }
    if (document.phase !== 'games') {
      throw new Error('This course no longer accepts results.')
    }
    const wins = document.wins + (won ? 1 : 0)
    const losses = document.losses + (won ? 0 : 1)
    const finished = wins >= COURSE_MAX_WINS || losses >= COURSE_MAX_LOSSES
    try {
      await saveCourse({
        ...course,
        document: {
          ...document,
          wins,
          losses,
          results: [...document.results, outcome],
          phase: finished ? 'finished' : 'games',
        },
      })
      return { wins, losses }
    } catch (error) {
      if (!(error instanceof CourseConflict) || attempt > 0) {
        throw error
      }
    }
  }
}
