import type { DraftCard } from '@shared/api/contracts'
import {
  CourseConflict,
  courseAccount,
  listCourses,
  loadCourse,
  saveOpenedSealedPool,
  type Course,
  type CourseBuild,
} from '@shared/api/course-records'

import { webDraftCards } from '@shared/cards/catalog'
import {
  emptyCourse,
  newSeed,
  requireEditable,
  sealedEventName,
  submitCourseDeck,
  type LimitedMatchLaunch,
} from './course'
import { limitedEngine, type LimitedEngine } from './limited-engine'
import { CourseEditor } from './course-build'

export type SealedPhase = 'idle' | 'connecting' | 'deck_build' | 'playing' | 'finished'

const DEFAULT_SET = 'FDN'

/** React reads this store through `snapshot()`/`subscribe()`. */
export interface SealedSnapshot {
  phase: SealedPhase
  eventName: string | null
  pool: DraftCard[]
  build?: CourseBuild
  editorKey?: string
  matchLaunch: LimitedMatchLaunch | null
  /** A deck save is pending; the builder takes no second submit. */
  submitting: boolean
  error: string | null
}

/**
 * Sealed opens six boosters in the browser engine, saves the pool as a course
 * document, then builds a deck and launches the course's games.
 */
export class SealedStore {
  phase: SealedPhase = 'idle'
  eventName: string | null = null
  pool: DraftCard[] = []
  matchLaunch: LimitedMatchLaunch | null = null
  submitting = false
  error: string | null = null

  private course: Course | null = null
  private editor: CourseEditor | undefined
  private editError: string | null = null
  /** Bumped by reset and open, so late work from a left course is ignored. */
  private session = 0
  private subscribers = new Set<() => void>()

  private readonly engine: LimitedEngine

  constructor(engine: LimitedEngine = limitedEngine) {
    this.engine = engine
  }

  snapshot(): SealedSnapshot {
    return {
      phase: this.phase,
      eventName: this.eventName,
      pool: this.pool,
      build: this.editor?.build,
      editorKey: this.editor?.key,
      matchLaunch: this.matchLaunch,
      submitting: this.submitting,
      error: this.error ?? this.editError,
    }
  }

  subscribe(listener: () => void): () => void {
    this.subscribers.add(listener)
    return () => this.subscribers.delete(listener)
  }

  private notify(): void {
    for (const listener of this.subscribers) {
      listener()
    }
  }

  /** React's error-clearing flows (e.g. LimitedView) call this instead of assigning `error` directly, so clearing it notifies subscribers. */
  setError(message: string | null): void {
    this.error = message
    this.notify()
  }

  /** Resume a sealed pool that has no submitted deck yet, after a reload or in another browser. */
  async tryResume(): Promise<boolean> {
    if (this.phase !== 'idle') {
      return false
    }
    try {
      const course = (await listCourses()).find(
        ({ document }) => document.kind === 'sealed' && document.phase === 'deck_build',
      )
      if (!course || this.phase !== 'idle') {
        return false
      }
      await this.open(course)
      return true
    } catch {
      return false
    } finally {
      this.notify()
    }
  }

  /** Open a sealed pool for a set, or reopen the unfinished one. */
  async startSealed(setCode = DEFAULT_SET): Promise<boolean> {
    const account = courseAccount()
    this.phase = 'connecting'
    this.error = null
    this.pool = []
    this.matchLaunch = null
    this.notify()
    const eventName = sealedEventName(setCode)
    try {
      const existing = await loadCourse(eventName)
      if (existing && existing.document.phase !== 'finished') {
        await this.open(existing)
        return true
      }
      const catalogVersion = await this.engine.catalogVersion()
      const seed = newSeed()
      const pool = await this.engine.sealed({ set: setCode, seed, catalogVersion })
      this.engine.release()
      const opened = await saveOpenedSealedPool({
        eventName,
        account,
        revision: existing?.revision ?? 0,
        document: { ...emptyCourse('sealed', setCode, seed, catalogVersion), pool },
      })
      await this.open(opened.course)
      this.editError = opened.warning
      return true
    } catch (err) {
      // Another window opened this event first: open its pool instead.
      if (err instanceof CourseConflict && (await this.reload(eventName, err))) {
        return true
      }
      if (!(err instanceof CourseConflict)) {
        this.error = err instanceof Error ? err.message : 'network_error'
      }
      this.phase = 'idle'
      return false
    } finally {
      this.notify()
    }
  }

  /** Save the built deck to the course, then hand its next game to the route. */
  async submitDeck(mainboard: string[], sideboard: string[]): Promise<void> {
    const course = this.course
    const editor = this.editor
    const eventName = this.eventName
    if (!course || !eventName || this.submitting) {
      return
    }
    const session = this.session
    this.submitting = true
    this.error = null
    this.notify()
    try {
      const submitted = await submitCourseDeck(
        editor ? await editor.current() : course,
        mainboard,
        sideboard,
      )
      await editor?.clear()
      // The player left the builder or opened another course while this saved.
      if (session !== this.session) {
        return
      }
      this.course = submitted.course
      this.matchLaunch = submitted.launch
      this.phase = 'playing'
    } catch (err) {
      if (session !== this.session) {
        return
      }
      if (err instanceof CourseConflict) {
        await this.reload(eventName, err)
      } else {
        this.error = err instanceof Error ? err.message : 'network_error'
      }
    } finally {
      if (session === this.session) {
        this.submitting = false
      }
      this.notify()
    }
  }

  async saveBuild(build: CourseBuild, editorKey = this.editor?.key): Promise<boolean> {
    return !this.submitting && this.editor?.key === editorKey && (this.editor?.save(build) ?? false)
  }

  /** Open a saved course's pool in the deck builder. */
  async editCourse(course: Course): Promise<void> {
    requireEditable(course)
    this.reset()
    await this.open(course)
    this.notify()
  }

  /** Reset to idle. */
  reset(): void {
    this.session++
    this.phase = 'idle'
    this.eventName = null
    this.course = null
    this.editor = undefined
    this.editError = null
    this.pool = []
    this.matchLaunch = null
    this.submitting = false
    this.error = null
    this.engine.release()
    this.notify()
  }

  private async open(course: Course): Promise<void> {
    const session = ++this.session
    const pool = await webDraftCards(course.document.pool)
    if (session !== this.session) {
      return
    }
    this.course = course
    this.editError = null
    this.editor = undefined
    this.eventName = course.eventName
    this.pool = pool
    this.submitting = false
    if (course.document.phase === 'finished') {
      this.phase = 'finished'
      return
    }
    const editor = new CourseEditor(course, (error) => {
      if (this.editor === editor) {
        this.editError = error
        this.notify()
      }
    })
    this.editor = editor
    editor.resume()
    this.phase = 'deck_build'
  }

  /**
   * Opens the course another window saved under `eventName`. A failed reload
   * keeps the current state and says so; the next save conflicts and retries it.
   */
  private async reload(eventName: string, conflict: CourseConflict): Promise<boolean> {
    try {
      const course = await loadCourse(eventName)
      if (!course) {
        this.reset()
        this.error = 'This course was deleted in another window.'
        return false
      }
      await this.open(course)
      this.error = `${conflict.message} It has been reloaded.`
      return true
    } catch (reloadError) {
      const reason = reloadError instanceof Error ? reloadError.message : 'network_error'
      this.error = `${conflict.message} Reloading it failed: ${reason}`
      return false
    }
  }
}

export const sealedStore = new SealedStore()
