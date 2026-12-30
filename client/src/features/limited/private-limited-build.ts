import { z } from 'zod'
import { CourseBuildSchema } from '@shared/api/course-records'
import { localStore, lockStorage } from '@shared/browser-storage'

type BuildWrite = 'saved' | 'failed' | 'conflict'

const TablePoolSchema = z.object({
  mode: z.enum(['draft', 'sealed']),
  pool: z.array(z.string()),
  suggestedDeck: z.array(z.string()).optional(),
  sidePicks: z.array(z.string()).optional(),
  savedRows: CourseBuildSchema.optional(),
  parked: z.boolean().optional(),
})
export type TablePool = z.infer<typeof TablePoolSchema>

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
  return {
    value: () => current?.value,
    id: () => current?.id,
    isCurrent,
    save(value: T): Promise<BuildWrite> {
      return lockStorage(storageKey, () => {
        if (!isCurrent()) {
          return 'conflict'
        }
        current = { id: crypto.randomUUID(), value }
        return localStore.setItem(storageKey, JSON.stringify(current)) ? 'saved' : 'failed'
      })
    },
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

export const tableBuild = (seat: string) => privateBuild(`table:${seat}`, TablePoolSchema)
export const podBuild = (code: string) => privateBuild(`pod:${code}`, CourseBuildSchema)

export function privateBuildError(result: BuildWrite) {
  return result === 'conflict'
    ? 'This deck changed in another window. Reopen the builder to see the latest edit.'
    : result === 'failed'
      ? 'This browser could not keep your edits. Keep this page open to finish your deck.'
      : null
}
