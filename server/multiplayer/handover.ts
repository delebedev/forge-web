/** How a server passes its tables and draft pods to the next one on the same state folder, which may already be running. */
import { HOST_GRACE_MS } from '../contract/table-wire.ts'
import { saveTables, takeTables, type Kept } from './handover-file.ts'

/** A new server waits this long for the old one to stop. */
export const HANDOVER_MS = 60_000
const LOOK_MS = 100
/** After a restart the host's page may still be waiting for its next try, or be asleep. */
export const RESTART_GRACE_MS = 2 * HOST_GRACE_MS
/** Service restart: not a `TABLE_CLOSE` code, so the page connects again. */
const RESTARTING = 1012

/** Closes a connection to something that the next server restores. */
export function pauseSocket(socket: { close: (code: number, reason: string) => void }) {
  socket.close(RESTARTING, 'Server restarting')
}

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
  private restore!: (kept: Kept) => void
  /** Set for good once this server saves what it has. */
  stopping = false
  private looking: ReturnType<typeof setInterval> | undefined
  private deadline: ReturnType<typeof setTimeout> | undefined

  constructor(file: string | null) {
    this.file = file
    this.over = new Promise((resolve) => (this.finish = resolve))
  }

  /** Takes over what an older server leaves, now or while this one already runs. */
  start(restore: (kept: Kept) => void) {
    this.restore = restore
    if (this.file === null) {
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

  /** Whether to answer 503 for a code. Answering `gone` would end something that is only paused. */
  refuses(known: boolean): boolean {
    return this.stopping || (this.waiting && !known)
  }

  /** Stops looking and returns whether everything is safe for the next server. */
  save(kept: () => Kept): boolean {
    this.stopping = true
    clearInterval(this.looking)
    let saved: ReturnType<typeof saveTables> = false
    // Another server that stops at the same moment may leave its file first; its tables go into this one.
    for (let attempt = 0; this.file !== null && attempt < 5; attempt++) {
      this.look()
      saved = saveTables(this.file, kept(), this.waiting)
      if (saved !== 'occupied') {
        break
      }
    }
    this.end()
    return saved === true
  }

  private look() {
    const { last, ...kept } = takeTables(this.file!)
    if (kept.tables.length > 0 || kept.pods.length > 0) {
      this.restore(kept)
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
