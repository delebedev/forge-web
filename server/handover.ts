/** How a server passes its tables to the next one on the same state folder, which may already be running. */
import { saveTables, takeTables } from './table-file.ts'
import type { Table } from './table-lobby.ts'

/** A new server waits this long for the old one to stop. */
export const HANDOVER_MS = 60_000
const LOOK_MS = 100

/**
 * The old server writes the file as the last thing it does with the state folder, also without tables. Until it
 * appears, the new one cannot tell a table that is still on the old server from one that never was.
 */
export class Handover {
  /** Resolves when no other server uses the state folder any more, or none was found in time. */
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
    this.looking = setInterval(() => this.look(), LOOK_MS).unref()
    this.deadline = setTimeout(() => this.end(), HANDOVER_MS).unref()
    if (file === null) {
      this.end()
    } else {
      this.look()
    }
  }

  get waiting(): boolean {
    return this.deadline !== undefined
  }

  /** Whether the tables are safe for the next server. */
  save(tables: () => readonly Table[]): boolean {
    if (this.file === null) {
      return false
    }
    // An older server may have stopped just now, or a newer one that never replaced this one.
    this.look()
    const { waiting } = this
    this.end()
    return saveTables(this.file, tables(), waiting)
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
    clearInterval(this.looking)
    clearTimeout(this.deadline)
    this.deadline = undefined
    this.finish()
  }
}
