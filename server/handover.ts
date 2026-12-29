/** How a server passes its tables to the next one on the same state folder, which may already be running. */
import { saveTables, takeTables } from './table-file.ts'
import type { Table } from './table-lobby.ts'

/** A new server waits this long for the old one to stop. */
export const HANDOVER_MS = 60_000
const LOOK_MS = 100

/**
 * The old server writes the file once its replay chunks are on disk, also without tables. Requests it already accepted
 * may still write to the database. Until the file appears, the new server cannot tell a table that is still on the
 * old one from one that never was.
 */
export class Handover {
  /** Resolves when the old server has left its file and writes no more replays, or none was found in time. */
  readonly over: Promise<void>
  private finish!: () => void
  private readonly file: string | null
  private readonly restore: (tables: Table[]) => void
  private looking: ReturnType<typeof setInterval> | undefined
  private deadline: ReturnType<typeof setTimeout> | undefined

  constructor(file: string | null, restore: (tables: Table[]) => void) {
    this.file = file
    this.restore = restore
    this.over = new Promise((resolve) => (this.finish = resolve))
    if (file === null) {
      this.finish()
      return
    }
    // Goes on after the wait: a newer server that fails gives its tables back to this one.
    this.looking = setInterval(() => this.look(), LOOK_MS).unref()
    this.deadline = setTimeout(() => this.end(), HANDOVER_MS).unref()
    this.look()
  }

  get waiting(): boolean {
    return this.deadline !== undefined
  }

  /** Stops looking and returns whether the tables are safe for the next server. */
  save(tables: () => readonly Table[]): boolean {
    clearInterval(this.looking)
    let saved: ReturnType<typeof saveTables> = false
    // Another server that stops at the same moment may leave its file first; its tables go into this one.
    for (let attempt = 0; this.file !== null && attempt < 5; attempt++) {
      this.look()
      saved = saveTables(this.file, tables(), this.waiting)
      if (saved !== 'occupied') {
        break
      }
    }
    this.end()
    return saved === true
  }

  private look() {
    const { tables, last } = takeTables(this.file!)
    if (tables.length > 0) {
      this.restore(tables)
    }
    if (last) {
      this.end()
    }
  }

  private end() {
    clearTimeout(this.deadline)
    this.deadline = undefined
    this.finish()
  }
}
