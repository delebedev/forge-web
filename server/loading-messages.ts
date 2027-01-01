import { readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { isOperator } from './auth/routes.ts'
import { LoadingMessagesSchema, type LoadingMessage } from './contract/wire-schemas.ts'
import defaults from './default-loading-messages.json'
import { BadRequest, MalformedBody, empty, json, readJson, type Routes } from './platform/http.ts'

const starterMessages = LoadingMessagesSchema.parse(defaults)
const CACHE_SECONDS = 60

async function readMessages(path: string): Promise<LoadingMessage[]> {
  try {
    const content = await readFile(path, 'utf8')
    return LoadingMessagesSchema.parse(JSON.parse(content))
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === 'ENOENT') {
      return starterMessages
    }
    throw new Error('Cannot read the loading messages file')
  }
}

/** Each writer has its own temporary file. Readers see the old or new list, even during a release. */
async function replaceMessages(path: string, messages: LoadingMessage[]): Promise<void> {
  const temporary = `${path}.${crypto.randomUUID()}.tmp`
  try {
    await writeFile(temporary, JSON.stringify(messages), { mode: 0o600 })
    await rename(temporary, path)
  } catch (cause) {
    await unlink(temporary).catch(() => {})
    throw cause
  }
}

export function loadingMessageRoutes(path: string, operatorToken: string): Routes {
  return {
    '/api/loading-messages': {
      GET: async (ctx) => {
        const messages = await readMessages(path)
        const now = Date.now()
        let expiresIn = CACHE_SECONDS
        const active = messages.filter(({ until }) => {
          if (until === undefined) {
            return true
          }
          const remaining = Date.parse(until) - now
          if (remaining <= 0) {
            return false
          }
          expiresIn = Math.min(expiresIn, Math.floor(remaining / 1000))
          return true
        })
        ctx.headers.set('Cache-Control', `public, max-age=${expiresIn}`)
        return json(active)
      },
    },
    '/api/operator/loading-messages': {
      PUT: async (ctx) => {
        ctx.headers.set('Cache-Control', 'no-store')
        if (!isOperator(ctx, operatorToken)) {
          return empty(404)
        }
        let messages: LoadingMessage[]
        try {
          messages = await readJson(ctx, LoadingMessagesSchema)
        } catch (error) {
          if (error instanceof MalformedBody) {
            throw new BadRequest(error.message)
          }
          throw error
        }
        await replaceMessages(path, messages)
        return empty(204)
      },
    },
  }
}
