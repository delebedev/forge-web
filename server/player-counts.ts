import { Database } from 'bun:sqlite'
import { Logger } from './platform/log.ts'

type Count = { registered: number; guest: number }
/** So far in this hour and day, and the whole of the ones before. */
export type PlayersSeen = { hour: Count; day: Count; lastHour: Count; lastDay?: Count }
const HOUR_MS = 3_600_000

const log = new Logger('forge.web.server.PlayerCounts')

function openCounts(file: string): Database {
  const db = new Database(file, { create: true, strict: true })
  try {
    // During a release two servers write here, and a count is not worth a long wait.
    db.run('PRAGMA busy_timeout = 250')
    db.run(
      `CREATE TABLE IF NOT EXISTS seen (
         period TEXT NOT NULL, kind TEXT NOT NULL, id TEXT NOT NULL, PRIMARY KEY (period, kind, id)
       ) WITHOUT ROWID`,
    )
    return db
  } catch (cause) {
    db.close()
    throw cause
  }
}

/**
 * How many different people started a game this hour and this day (UTC): accounts, and browsers
 * without one. The ids stay in this file and go an hour after their day is over. It is a file of its own, so
 * it needs no migration, a restart keeps the day's count, and losing it loses no player's data.
 */
export class PlayerCounts {
  private readonly db: Database
  private readonly now: () => number
  private failed = false

  constructor(file: string, now: () => number = Date.now) {
    this.now = now
    try {
      this.db = openCounts(file)
    } catch (cause) {
      log.warn('Players are counted only until a restart', {}, cause)
      this.db = openCounts(':memory:')
    }
  }

  /** `2026-12-31` and `2026-12-31T14`. */
  private periods(at = this.now()) {
    const iso = new Date(at).toISOString()
    return { day: iso.slice(0, 10), hour: iso.slice(0, 13) }
  }

  /** Someone started a game. Without an account or a browser id there is nobody to count. */
  seen(account: string | null, device: string | undefined): void {
    const id = account ?? device
    if (!id) {
      return
    }
    const kind = account ? 'registered' : 'guest'
    const { day, hour } = this.periods()
    try {
      this.db
        .query('INSERT OR IGNORE INTO seen (period, kind, id) VALUES (?1, ?3, ?4), (?2, ?3, ?4)')
        .run(day, hour, kind, id)
    } catch (cause) {
      if (!this.failed) {
        this.failed = true
        log.warn('Players are not counted', {}, cause)
      }
    }
  }

  /** Read every few minutes. The last day is kept, and told, for the first hour of the next. */
  counts(): PlayersSeen {
    const { day, hour } = this.periods()
    const last = this.periods(this.now() - HOUR_MS)
    this.db.query('DELETE FROM seen WHERE period < ?').run(last.day)
    const count = (period: string) =>
      this.db
        .query(
          `SELECT count(*) FILTER (WHERE kind = 'registered') AS registered,
                  count(*) FILTER (WHERE kind = 'guest') AS guest FROM seen WHERE period = ?`,
        )
        .get(period) as Count
    return {
      hour: count(hour),
      day: count(day),
      lastHour: count(last.hour),
      ...(last.day !== day && { lastDay: count(last.day) }),
    }
  }

  close(): void {
    this.db.close()
  }
}
