import { z } from 'zod'
import { CourseBuildSchema } from '@shared/api/course-records'
import { localStore, lockStorage } from '@shared/browser-storage'

type BuildWrite = 'saved' | 'failed' | 'conflict'

const TablePoolSchema = z.object({
  pool: z.array(z.string()),
  suggestedDeck: z.array(z.string()).optional(),
  sidePicks: z.array(z.string()).optional(),
  savedRows: CourseBuildSchema.optional(),
  parked: z.boolean().optional(),
})
const TABLE_MODES = ['draft', 'sealed'] as const
type TableMode = (typeof TABLE_MODES)[number]

/** A private editor never writes a course or sends an unfinished deck to the relay. */
function privateBuild<T>(key: string, schema: z.ZodType<T>) {
  const storageKey = `forge:limited-build:${key}`
  const record = z.object({ id: z.string(), value: schema })
  function read() {
    try {
      return record.parse(JSON.parse(localStore.getItem(storageKey) ?? 'null'))
    } catch {
      return undefined
    }
  }
  let current = read()
  const isCurrent = () => current?.id === read()?.id
  function update(change: (kept: T | undefined) => T | undefined): Promise<BuildWrite> {
    return lockStorage(storageKey, () => {
      if (!isCurrent()) {
        return 'conflict'
      }
      const next = change(current?.value)
      if (next === undefined) {
        return 'saved'
      }
      current = { id: crypto.randomUUID(), value: next }
      return localStore.setItem(storageKey, JSON.stringify(current)) ? 'saved' : 'failed'
    })
  }
  return {
    value: () => current?.value,
    id: () => current?.id,
    isCurrent,
    save: (value: T) => update(() => value),
    update,
    clear(id = current?.id) {
      return lockStorage(storageKey, () => {
        if (id === current?.id && isCurrent()) {
          localStore.removeItem(storageKey)
          current = undefined
        }
      })
    },
  }
}

export const tableBuild = (seat: string, mode: TableMode) =>
  privateBuild(`table:${seat}:${mode}`, TablePoolSchema)

export function activeTableBuild(seat: string) {
  return TABLE_MODES.find((mode) => {
    const saved = tableBuild(seat, mode).value()
    return saved && !saved.parked
  })
}

export async function clearTableBuilds(seat: string): Promise<void> {
  await Promise.all(TABLE_MODES.map((mode) => tableBuild(seat, mode).clear()))
}
export const podBuild = (code: string) => privateBuild(`pod:${code}`, CourseBuildSchema)

export function privateBuildError(result: BuildWrite) {
  return result === 'conflict'
    ? 'This deck changed in another window. Reopen the builder to see the latest edit.'
    : result === 'failed'
      ? 'This browser could not keep your edits. Keep this page open to finish your deck.'
      : null
}
