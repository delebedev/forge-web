import { z } from 'zod'
import {
  CourseConflict,
  CourseEditSchema,
  courseAccount,
  loadCourse,
  saveCourse,
  type Course,
  type CourseBuild,
  type CourseEdit,
} from '@shared/api/course-records'
import { localStore, lockStorage } from '@shared/browser-storage'

const JournalSchema = z.object({
  seed: z.number().nullable(),
  revision: z.number(),
  games: z.number(),
  submitted: z.string(),
  fromEdit: z.string().nullable(),
  edit: CourseEditSchema,
})
type Journal = z.infer<typeof JournalSchema>

const sameEdit = (a?: CourseEdit | null, b?: CourseEdit | null) => a?.id === b?.id

/** One editor's unfinished deck. Store it before sending anything to the account. */
export class CourseEditor {
  readonly key: string = crypto.randomUUID()
  private readonly account: string | null
  private readonly storageKey: string
  private readonly writer: string
  private course: Course
  private readonly status: (error: string | null) => void
  private journal: Journal | undefined
  private edit: CourseEdit | undefined
  private writing: Promise<void> | undefined
  private durable = true

  constructor(course: Course, status: (error: string | null) => void) {
    this.course = course
    this.status = status
    this.account = course.account === undefined ? courseAccount() : course.account
    this.storageKey = `forge:course-edit:${JSON.stringify([this.account, course.eventName, course.document.seed])}`
    const journal = this.read()
    const remote = course.document.deckInProgress
    this.journal = journal
    const local =
      journal &&
      (course.revision <= journal.revision ||
        sameEdit(journal.edit, remote) ||
        (journal.edit.writer === remote?.writer && journal.edit.version > remote.version) ||
        resultAdvanced(course, journal))
    this.edit = local ? journal.edit : (remote ?? undefined)
    // Only inherit a writer from this browser's own journal, never from an account load.
    this.writer = local ? journal.edit.writer : this.key
  }

  get build(): CourseBuild | undefined {
    return this.edit?.build ?? this.course.document.deck ?? undefined
  }

  async save(build: CourseBuild): Promise<boolean> {
    const saved = await lockStorage(this.storageKey, () => {
      try {
        this.requireCurrent()
      } catch (error) {
        this.tell(error)
        return false
      }
      const edit = {
        id: crypto.randomUUID(),
        writer: this.writer,
        version: this.edit?.writer === this.writer ? this.edit.version + 1 : 1,
        build,
      }
      this.edit = edit
      const { seed, deck, wins, losses } = this.course.document
      this.journal = {
        seed,
        revision: this.course.revision,
        games: wins + losses,
        submitted: JSON.stringify(deck),
        fromEdit: this.course.document.deckInProgress?.id ?? null,
        edit,
      }
      this.durable = localStore.setItem(this.storageKey, JSON.stringify(this.journal))
      if (!this.durable) {
        this.status('This browser could not keep your edits. Keep this page open until they save.')
      }
      return true
    })
    if (saved) {
      void this.flush()
    }
    return saved
  }

  resume(): void {
    void this.flush()
  }

  /** Submission and deletion use the same revision as the last completed edit save. */
  async current(): Promise<Course> {
    this.requireCurrent()
    await this.flush()
    this.requireCurrent()
    return this.course
  }

  clear(): Promise<void> {
    return lockStorage(this.storageKey, () => {
      if (sameEdit(this.journal?.edit, this.read()?.edit)) {
        localStore.removeItem(this.storageKey)
      }
    })
  }

  private read(): Journal | undefined {
    try {
      const parsed = JournalSchema.safeParse(
        JSON.parse(localStore.getItem(this.storageKey) ?? 'null'),
      )
      return parsed.success && parsed.data.seed === this.course.document.seed
        ? parsed.data
        : undefined
    } catch {
      return undefined
    }
  }

  private requireCurrent(): void {
    if (courseAccount() !== this.account) {
      throw new Error('The account changed. Reopen the pool to continue editing.')
    }
    if (!sameEdit(this.journal?.edit, this.read()?.edit)) {
      throw new CourseConflict()
    }
  }

  private tell(error: unknown): void {
    this.status(
      error instanceof CourseConflict
        ? 'This deck changed in another window. Reopen the pool to see the latest edit.'
        : error instanceof Error
          ? error.message
          : 'Could not save your deck.',
    )
  }

  private flush(): Promise<void> {
    if (!this.edit || sameEdit(this.edit, this.course.document.deckInProgress)) {
      return this.writing ?? Promise.resolve()
    }
    this.writing ??= this.write().finally(() => {
      this.writing = undefined
    })
    return this.writing
  }

  private async write(): Promise<void> {
    while (this.edit && !sameEdit(this.edit, this.course.document.deckInProgress)) {
      const edit = this.edit
      try {
        this.requireCurrent()
        try {
          this.course = await this.writeEdit(edit)
        } catch (error) {
          if (!(error instanceof CourseConflict)) {
            throw error
          }
          // A reopened editor can race the previous editor's in-flight request.
          // Only an earlier snapshot in this exact edit sequence can be rebased.
          const latest = await loadCourse(this.course.eventName)
          const prior = latest?.document.deckInProgress
          const previous = this.course.document.deckInProgress
          const earlierEdit =
            prior?.writer === edit.writer &&
            (previous?.writer !== edit.writer || prior.version >= previous.version) &&
            (prior.version < edit.version || sameEdit(prior, edit))
          if (
            !latest ||
            latest.document.seed !== this.course.document.seed ||
            latest.document.phase !== this.course.document.phase ||
            (!earlierEdit && !(this.journal && resultAdvanced(latest, this.journal)))
          ) {
            throw error
          }
          this.requireCurrent()
          const base = this.course
          this.course = latest
          if (!sameEdit(prior, edit)) {
            try {
              this.course = await this.writeEdit(edit)
            } catch (retryError) {
              this.course = base
              throw retryError
            }
          }
        }
        await this.acknowledge(edit)
        this.status(
          this.account || this.durable ? null : 'Edits are kept only while this page is open.',
        )
      } catch (error) {
        this.tell(error)
        return
      }
    }
  }

  private writeEdit(edit: CourseEdit): Promise<Course> {
    return saveCourse(
      {
        ...this.course,
        document: { ...this.course.document, deckInProgress: edit },
      },
      true,
    )
  }

  private acknowledge(edit: CourseEdit): Promise<void> {
    return lockStorage(this.storageKey, () => {
      const kept = this.read()
      if (!kept || !sameEdit(kept.edit, edit) || kept.revision > this.course.revision) {
        return
      }
      const { wins, losses } = this.course.document
      this.journal = {
        ...kept,
        revision: this.course.revision,
        games: wins + losses,
        fromEdit: edit.id,
      }
      this.durable = localStore.setItem(this.storageKey, JSON.stringify(this.journal))
    })
  }
}

function resultAdvanced(course: Course, journal: Journal): boolean {
  const { deck, deckInProgress, phase, wins, losses } = course.document
  return (
    phase === 'games' &&
    wins + losses > journal.games &&
    JSON.stringify(deck) === journal.submitted &&
    // An earlier page can record a result through a server that doesn't keep this field.
    (deckInProgress === undefined || (deckInProgress?.id ?? null) === journal.fromEdit)
  )
}
