/** The tables a planned stop leaves for the next start, in one file. It holds browser ids: never log its content. */
import { linkSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { z } from 'zod'
import {
  RelayPageSchema,
  TABLE_SEATS,
  TableCodeSchema,
  TableDeckSchema,
  TableSeatSchema,
  TableStateSchema,
} from './contract/table-wire.ts'
import { Logger } from './platform/log.ts'
import type { Table } from './table-lobby.ts'

/** Raise it when an older server would misread the file. */
const VERSION = 1
/** Pages stop trying to get their table back after two minutes. */
export const TABLE_FILE_MAX_AGE_MS = 120_000

const Count = z.number().int().min(0)

const SavedSeatSchema = TableSeatSchema.pick({
  kind: true,
  name: true,
  ready: true,
  link: true,
  left: true,
  player: true,
}).extend({
  number: TableSeatSchema.shape.seat,
  owner: z.object({ browserId: z.string(), as: z.number().int() }).nullable(),
  page: RelayPageSchema.or(z.literal('')),
  deck: TableDeckSchema.nullable(),
})

const SavedTableSchema = TableStateSchema.pick({
  format: true,
  stage: true,
  game: true,
  last: true,
}).extend({
  code: TableCodeSchema.shape.code,
  logId: z.string(),
  createdAt: z.number(),
  hostBrowserId: z.string(),
  hostAccount: z.string().nullable(),
  seats: z
    .array(SavedSeatSchema)
    .length(TABLE_SEATS)
    .refine((seats) => seats.every(({ number }, index) => number === index + 1)),
  guests: Count,
  rejoins: Count,
  messages: Count,
  bytes: Count,
})

const FileSchema = z.object({
  version: z.literal(VERSION),
  savedAt: z.number(),
  /** The writer was itself waiting for an older server, which may still run. */
  waiting: z.boolean().default(false),
  tables: z.array(SavedTableSchema),
})

const log = new Logger('forge.web.server.friends.TableFile')

/** Whether the tables are safe on disk, or `occupied` when another server just left its own there. */
export function saveTables(
  file: string,
  tables: readonly Table[],
  waiting: boolean,
): boolean | 'occupied' {
  const temporary = `${file}.${process.pid}.tmp`
  try {
    // The schema leaves out the sockets and the timer.
    const content = FileSchema.parse({ version: VERSION, savedAt: Date.now(), waiting, tables })
    // The mode counts only for a new file.
    rmSync(temporary, { force: true })
    writeFileSync(temporary, JSON.stringify(content), { mode: 0o600 })
    // Unlike a rename, this never replaces a file.
    linkSync(temporary, file)
    return true
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === 'EEXIST') {
      return 'occupied'
    }
    log.error('Tables not saved', { error: errorName(cause) })
    return false
  } finally {
    rmSync(temporary, { force: true })
  }
}

/**
 * The saved tables, once: the file is gone afterwards. None when it is missing, old or not understood.
 * `last` says that the server which wrote it was the only other one.
 */
export function takeTables(file: string): { tables: Table[]; last: boolean } {
  let content: string
  try {
    content = readFileSync(file, 'utf8')
    rmSync(file)
  } catch (cause) {
    const missing = (cause as NodeJS.ErrnoException).code === 'ENOENT'
    if (!missing) {
      log.warn('Saved tables ignored', { reason: 'unreadable', error: errorName(cause) })
    }
    return { tables: [], last: !missing }
  }
  const saved = parse(content)
  if (saved === null || Date.now() - saved.savedAt > TABLE_FILE_MAX_AGE_MS) {
    log.warn('Saved tables ignored', { reason: saved === null ? 'not-understood' : 'too-old' })
    // An old file is left over from an earlier stop. One not understood comes from a newer server that just stopped.
    return { tables: [], last: saved === null }
  }
  const tables = saved.tables.map((table) => ({
    ...table,
    grace: undefined,
    seats: table.seats.map((seat) => ({ ...seat, socket: null })),
  }))
  return { tables, last: !saved.waiting }
}

function parse(content: string): z.infer<typeof FileSchema> | null {
  try {
    return FileSchema.safeParse(JSON.parse(content)).data ?? null
  } catch {
    return null
  }
}

/** A parser's message can quote what it read, so only the kind of error is logged. */
function errorName(cause: unknown): string {
  return (cause as NodeJS.ErrnoException).code ?? (cause instanceof Error ? cause.name : 'unknown')
}
