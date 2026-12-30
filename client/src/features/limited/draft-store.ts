import type { DraftCard } from '@shared/api/contracts'
import {
  CourseConflict,
  courseAccount,
  deleteCourse,
  draftEventName,
  draftSelectionKey,
  listCourses,
  loadCourse,
  saveCourse,
  type Course,
  type CourseBuild,
  type DraftPackSets,
} from '@shared/api/course-records'
import { CourseEditor } from './course-build'

import { webDraftCards } from '@shared/cards/catalog'
import {
  draftPackSets,
  emptyCourse,
  newSeed,
  requireEditable,
  submitCourseDeck,
  type LimitedMatchLaunch,
} from './course'
import { limitedEngine, type DraftState, type LimitedEngine } from './limited-engine'

export type DraftPhase =
  'idle' | 'connecting' | 'interrupted' | 'drafting' | 'deck_build' | 'playing' | 'finished'

const DEFAULT_SET = 'FDN'

/** React reads this store through `snapshot()`/`subscribe()`. */
export interface DraftSnapshot {
  set: string | null
  packSets?: DraftPackSets
  recommendation: string | null
  suggestedDeck?: string[]
  build?: CourseBuild
  editorKey?: string
  sidePicks?: string[]
  phase: DraftPhase
  sessionId: string | null
  pack: DraftCard[]
  pool: DraftCard[]
  round: number
  pick: number
  poolSize: number
  matchLaunch: LimitedMatchLaunch | null
  error: string | null
  picking: boolean
  submitting: boolean
}

/**
 * Drives a draft in the browser engine and saves its course document after
 * every pick, so a reload or another browser resumes it from the same seed.
 */
export class DraftStore {
  phase: DraftPhase = 'idle'
  sessionId: string | null = null
  pack: DraftCard[] = []
  pool: DraftCard[] = []
  round = 0
  pick = 0
  poolSize = 0
  matchLaunch: LimitedMatchLaunch | null = null
  error: string | null = null
  picking = false
  submitting = false

  private recommendation: string | null = null
  private course: Course | null = null
  private editor: CourseEditor | undefined
  private editError: string | null = null
  private discarding = false
  private pickInFlight: Promise<void> = Promise.resolve()
  private subscribers = new Set<() => void>()

  private readonly engine: LimitedEngine

  constructor(engine: LimitedEngine = limitedEngine) {
    this.engine = engine
  }

  snapshot(): DraftSnapshot {
    return {
      phase: this.phase,
      set: this.course?.document.set ?? null,
      packSets: this.course?.document.packSets,
      recommendation: this.recommendation,
      suggestedDeck: this.course?.document.suggestedDeck,
      build: this.editor?.build,
      editorKey: this.editor?.key,
      sidePicks: this.course?.document.sidePicks,
      sessionId: this.sessionId,
      pack: this.pack,
      pool: this.pool,
      round: this.round,
      pick: this.pick,
      poolSize: this.poolSize,
      matchLaunch: this.matchLaunch,
      error: this.error ?? this.editError,
      picking: this.picking,
      submitting: this.submitting,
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

  /** Course records are newest first. Finished courses can suggest a set but never show Resume. */
  async draftHistory() {
    const courses = await listCourses().catch(() => [])
    const drafts = courses.map(({ document }) => document).filter(({ kind }) => kind === 'draft')
    const key = ({ set, packSets }: Course['document']) => draftSelectionKey(packSets ?? set)
    return {
      unfinished: drafts
        .filter(({ phase, deck }) => phase === 'drafting' || (phase === 'deck_build' && !deck))
        .map(key),
      editable: drafts
        .filter(({ phase, deck }) => phase === 'games' || (phase === 'deck_build' && deck))
        .map(key),
      recent: drafts.map(key),
    }
  }

  /** Start or reopen a draft with the given booster rounds in order. */
  async startDraft(selection: string | DraftPackSets = DEFAULT_SET): Promise<boolean> {
    const account = courseAccount()
    this.phase = 'connecting'
    this.error = null
    this.pool = []
    this.pack = []
    this.notify()
    const key = draftSelectionKey(selection)
    const packSets = draftPackSets(key)
    const eventName = draftEventName(key)
    try {
      const existing = await loadCourse(eventName)
      if (existing && existing.document.phase !== 'finished') {
        await this.open(existing)
        return true
      }
      const catalogVersion = await this.engine.catalogVersion()
      const document = emptyCourse('draft', packSets[0], newSeed(), catalogVersion)
      if (key !== packSets[0]) {
        document.packSets = packSets
      }
      const state = await this.engine.draft({ ...this.draftRequest(document), picks: [] })
      this.course = await saveCourse({
        eventName,
        account,
        revision: existing?.revision ?? 0,
        document,
      })
      this.sessionId = eventName
      await this.showPack(state)
      return true
    } catch (err) {
      // Another window started this event first: open its course instead.
      if (!(err instanceof CourseConflict)) {
        this.fail(err)
        return false
      }
      if (await this.reload(eventName, err)) {
        return true
      }
      this.phase = 'idle'
      return false
    } finally {
      this.notify()
    }
  }

  /** Pick a card from the current pack; the pick counts once the course is saved. */
  async pickCard(cardName: string, toSideboard = false): Promise<void> {
    const course = this.course
    if (this.picking || this.phase !== 'drafting' || !course) {
      return
    }
    if (!this.pack.some((candidate) => candidate.name === cardName)) {
      return
    }
    this.picking = true
    this.notify()
    let settled!: () => void
    this.pickInFlight = new Promise((resolve) => (settled = resolve))
    try {
      const picks = [...course.document.picks, cardName]
      const request = { ...this.draftRequest(course.document), picks }
      const state = await this.engine.draft(request)
      const document = { ...course.document, picks }
      if (toSideboard) {
        document.sidePicks = [...(document.sidePicks ?? []), cardName]
      }
      if (state.complete) {
        const result = await this.engine.completeDraft(request)
        this.course = await saveCourse({
          ...course,
          document: {
            ...document,
            pool: result.pool,
            botDecks: result.botDecks,
            suggestedDeck: result.suggestedDeck,
            phase: 'deck_build',
          },
        })
        this.engine.release()
        await this.showDeckBuild()
      } else {
        this.course = await saveCourse({ ...course, document })
        await this.showPack(state)
      }
      this.error = null
    } catch (err) {
      await this.recover(err)
    } finally {
      this.picking = false
      settled()
      this.notify()
    }
  }

  /** Save the built deck to the course, then hand its next game to the route. */
  async submitDeck(mainboard: string[], sideboard: string[]): Promise<void> {
    const course = this.course
    const editor = this.editor
    if (this.submitting || this.discarding || !course) {
      return
    }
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
      if (editor !== this.editor || course !== this.course) {
        return
      }
      this.course = submitted.course
      this.engine.release()
      this.matchLaunch = submitted.launch
      this.phase = 'playing'
    } catch (err) {
      if (editor === this.editor && course === this.course) {
        await this.recover(err)
      }
    } finally {
      if (editor === this.editor) {
        this.submitting = false
      }
      this.notify()
    }
  }

  async saveBuild(build: CourseBuild, editorKey = this.editor?.key): Promise<boolean> {
    return (
      !this.submitting &&
      !this.discarding &&
      this.editor?.key === editorKey &&
      (this.editor?.save(build) ?? false)
    )
  }

  /** Open a saved course's pool in the deck builder. */
  async editCourse(course: Course): Promise<void> {
    requireEditable(course)
    this.reset()
    this.course = course
    this.sessionId = course.eventName
    await this.showDeckBuild()
    this.notify()
  }

  /**
   * Delete the course before returning to setup so the same set starts a new
   * pod. A pick still saving finishes first, so its save cannot recreate the course.
   */
  async discardDraft(): Promise<void> {
    if (this.discarding || this.submitting) {
      return
    }
    this.discarding = true
    try {
      await this.pickInFlight
      if (!this.course) {
        this.reset()
        return
      }
      await deleteCourse(this.editor ? await this.editor.current() : this.course)
      await this.editor?.clear()
      this.reset()
    } catch (err) {
      this.setError(err instanceof Error ? err.message : 'network_error')
    } finally {
      this.discarding = false
    }
  }

  async restartInterruptedDraft(): Promise<void> {
    const document = this.course?.document
    if (this.phase !== 'interrupted' || !document) {
      return
    }
    await this.discardDraft()
    if (this.snapshot().phase === 'idle') {
      await this.startDraft(document.packSets ?? document.set)
    }
  }

  /** Reset to idle. */
  reset(): void {
    this.phase = 'idle'
    this.sessionId = null
    this.course = null
    this.editor = undefined
    this.editError = null
    this.pack = []
    this.pool = []
    this.recommendation = null
    this.round = 0
    this.pick = 0
    this.poolSize = 0
    this.matchLaunch = null
    this.error = null
    this.picking = false
    this.submitting = false
    this.engine.release()
    this.notify()
  }

  private draftRequest(document: Course['document']) {
    if (document.seed == null || document.catalogVersion == null) {
      throw new Error('This draft has no picks to replay.')
    }
    return {
      set: document.set,
      ...(document.packSets ? { packSets: document.packSets } : {}),
      seed: document.seed,
      picks: document.picks,
      catalogVersion: document.catalogVersion,
    }
  }

  private async open(course: Course): Promise<void> {
    this.course = course
    this.sessionId = course.eventName
    if (course.document.phase !== 'drafting') {
      await this.showDeckBuild()
      return
    }
    if (course.document.catalogVersion !== (await this.engine.catalogVersion())) {
      this.pool = await webDraftCards(course.document.picks)
      this.poolSize = this.pool.length
      this.pack = []
      this.phase = 'interrupted'
      return
    }
    await this.showPack(await this.engine.draft(this.draftRequest(course.document)))
  }

  private async showPack(state: DraftState): Promise<void> {
    this.recommendation = state.recommendation ?? null
    this.round = state.packNumber
    this.pick = state.pickNumber
    this.pack = await webDraftCards(state.pack)
    this.pool = await webDraftCards(state.pool)
    this.poolSize = this.pool.length
    this.phase = 'drafting'
  }

  private async showDeckBuild(): Promise<void> {
    const course = this.course
    this.pack = []
    const pool = await webDraftCards(course?.document.pool ?? [])
    if (!course || course !== this.course) {
      return
    }
    this.pool = pool
    this.editError = null
    this.editor = undefined
    this.submitting = false
    this.poolSize = pool.length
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

  /** A stale save reloads the saved course; other failures keep the current state. */
  private async recover(err: unknown): Promise<void> {
    if (!(err instanceof CourseConflict) || !this.sessionId) {
      this.error = err instanceof Error ? err.message : 'network_error'
      return
    }
    await this.reload(this.sessionId, err)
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

  private fail(err: unknown): void {
    this.error = err instanceof Error ? err.message : 'network_error'
    this.phase = 'idle'
  }
}

export const draftStore = new DraftStore()
