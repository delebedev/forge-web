/** The tables and draft pods a planned stop leaves for the next start, in one file. It holds browser ids: never log its content. */
import { linkSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { z } from 'zod'
import { PodCheckpointSchema, PodStateSchema, PodViewSchema } from '../contract/pod-wire.ts'
import {
  DeviceSchema,
  RelayPageSchema,
  TABLE_SEATS,
  TableCodeSchema,
  TableDeckSchema,
  TableNameSchema,
  TableSeatSchema,
  TableStateSchema,
} from '../contract/table-wire.ts'
import { Logger } from '../platform/log.ts'
import { personAt, type Pod } from './pods/state.ts'
import type { Table } from './tables/lobby.ts'

/** Raise it when an older server would misread the file. */
const VERSION = 1
/** After a longer outage a game's guests have most likely left. */
export const TABLE_FILE_MAX_AGE_MS = 120_000

const Count = z.number().int().min(0)
/** For the log, and missing in a file from a server that did not note them. */
const Devices = {
  hostDevice: DeviceSchema,
  guestDevices: z.array(DeviceSchema).default([]),
}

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
  ...Devices,
  rejoins: Count,
  messages: Count,
  bytes: Count,
})

/** A game between two of its players is not saved: both are free again in the restored pod. */
const SavedPodSchema = z
  .object({
    code: TableCodeSchema.shape.code,
    hostBrowserId: z.string(),
    revision: Count,
    /** These four are for the log, and missing in a file from a server that did not count them. */
    createdAt: z.number().optional(),
    guests: Count.optional(),
    peak: Count.optional(),
    games: Count.optional(),
    ...Devices,
    people: z.array(
      z.object({
        browserId: z.string(),
        seat: PodViewSchema.shape.seat,
        name: TableNameSchema,
        deck: TableDeckSchema.nullable(),
      }),
    ),
    draft: z
      .object({
        checkpoint: PodCheckpointSchema,
        views: z.array(PodViewSchema),
        pending: PodStateSchema.shape.recovery.unwrap().shape.pending,
      })
      .nullable(),
  })
  .refine(({ people, hostBrowserId }) =>
    people.some(({ browserId }) => browserId === hostBrowserId),
  )

const FileSchema = z.object({
  version: z.literal(VERSION),
  savedAt: z.number(),
  /** The writer was itself waiting for an older server, which may still run. */
  waiting: z.boolean().default(false),
  tables: z.array(SavedTableSchema),
  /** Missing in a file from a server that does not keep pods. Pods it cannot read must not cost the tables. */
  pods: z
    .array(SavedPodSchema)
    .default([])
    .catch(() => {
      log.warn('Saved pods ignored', { reason: 'not-understood' })
      return []
    }),
})

const log = new Logger('forge.web.server.friends.TableFile')

export interface Kept {
  tables: Table[]
  pods: Pod[]
}

/** Whether the tables are safe on disk, or `occupied` when another server just left its own there. */
export function saveTables(
  file: string,
  { tables, pods }: Kept,
  waiting: boolean,
): boolean | 'occupied' {
  const temporary = `${file}.${crypto.randomUUID()}.tmp`
  try {
    // The schema leaves out the sockets and the timer.
    const content = FileSchema.parse({
      version: VERSION,
      savedAt: Date.now(),
      waiting,
      tables,
      pods: pods.map(({ host, people, draft, ...pod }) => ({
        ...pod,
        hostBrowserId: host.browserId,
        people: [...people.values()],
        draft: draft && { ...draft, views: [...draft.views.values()] },
      })),
    })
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
export function takeTables(file: string): Kept & { last: boolean } {
  let content: string
  try {
    content = readFileSync(file, 'utf8')
    rmSync(file)
  } catch (cause) {
    const missing = (cause as NodeJS.ErrnoException).code === 'ENOENT'
    if (!missing) {
      log.warn('Saved tables ignored', { reason: 'unreadable', error: errorName(cause) })
    }
    return { tables: [], pods: [], last: !missing }
  }
  const saved = parse(content)
  if (saved === null || Date.now() - saved.savedAt > TABLE_FILE_MAX_AGE_MS) {
    log.warn('Saved tables ignored', { reason: saved === null ? 'not-understood' : 'too-old' })
    // An old file is left over from an earlier stop. One not understood comes from a newer server that just stopped.
    return { tables: [], pods: [], last: saved === null }
  }
  const tables = saved.tables.map((table) => ({
    ...table,
    grace: undefined,
    seats: table.seats.map((seat) => ({ ...seat, socket: null })),
  }))
  return { tables, pods: saved.pods.map(restorePod), last: !saved.waiting }
}

function restorePod({
  hostBrowserId,
  people: saved,
  draft,
  ...pod
}: z.infer<typeof SavedPodSchema>): Pod {
  const people = new Map(
    saved.map(({ browserId, name, seat, deck }) => [
      browserId,
      { ...personAt(browserId, name, seat), deck },
    ]),
  )
  return {
    ...pod,
    host: people.get(hostBrowserId)!,
    people,
    draft: draft && { ...draft, views: new Map(draft.views.map((view) => [view.seat, view])) },
    duels: new Set(),
    createdAt: pod.createdAt ?? Date.now(),
    guests: pod.guests ?? people.size - 1,
    peak: pod.peak ?? people.size,
    games: pod.games ?? 0,
  }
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
