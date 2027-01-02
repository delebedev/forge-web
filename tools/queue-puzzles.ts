import { basename, extname } from 'node:path'
import { parseArgs } from 'node:util'
import { z } from 'zod'
import { authoredPuzzle } from '../server/contract/authored-puzzle.ts'
import {
  PuzzleAssignmentSchema,
  PuzzleDateSchema,
  PuzzleQueueSchema,
} from '../server/contract/wire-schemas.ts'

const API = '/api/operator/puzzles'
const REQUEST_TIMEOUT_MS = 10_000
const usage =
  'Usage: bun tools/queue-puzzles.ts --url <operator-origin> [--site <public-origin>] [YYYY-MM-DD=]draft.pzl ...'

type QueueFetch = (url: URL, init: RequestInit) => Promise<Response>
const imageUris = z.object({ art_crop: z.url().optional() }).optional()
const scryfallCard = z.object({
  name: z.string().min(1),
  image_uris: imageUris,
  card_faces: z.array(z.object({ image_uris: imageUris })).optional(),
})

async function lookupCover(cover: string, fetcher: QueueFetch) {
  const url = new URL('https://api.scryfall.com/cards/named')
  url.searchParams.set('exact', cover)
  const response = await fetcher(url, {
    headers: { 'User-Agent': 'ForgeWeb/1.0', Accept: 'application/json' },
    redirect: 'error',
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  }).catch((cause) => {
    throw new Error(`Could not reach Scryfall to check cover "${cover}"`, { cause })
  })
  if (response.status === 404) {
    throw new Error(`Unknown cover "${cover}"`)
  }
  if (!response.ok) {
    throw new Error(`Scryfall lookup failed for cover "${cover}" (HTTP ${response.status})`)
  }
  const { name, image_uris, card_faces } = scryfallCard.parse(await response.json())
  const artwork =
    image_uris?.art_crop ?? card_faces?.map((face) => face.image_uris?.art_crop).find(Boolean)
  if (!artwork) {
    throw new Error(`Scryfall has no artwork link for cover "${name}"`)
  }
  return { name, artwork }
}

async function readDraft(argument: string) {
  const match = /^(\d{4}-\d{2}-\d{2})=(.+)$/.exec(argument)
  const file = match?.[2] ?? argument
  if (extname(file) !== '.pzl') {
    throw new Error('Expected [YYYY-MM-DD=]draft.pzl')
  }
  const id = basename(file, '.pzl')
  try {
    const date = match ? PuzzleDateSchema.parse(match[1]) : undefined
    return { puzzle: authoredPuzzle(id, await Bun.file(file).text()), date }
  } catch (error) {
    throw new Error(`${id}: ${(error as Error).message}`, { cause: error })
  }
}

function readOrigin(url: string): URL {
  const origin = new URL(url)
  const loopback =
    origin.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname)
  if ((origin.protocol !== 'https:' && !loopback) || origin.href !== `${origin.origin}/`) {
    throw new Error('Use an HTTPS origin or loopback HTTP origin without a path or credentials')
  }
  return origin
}

export async function queuePuzzles(args: string[], fetcher: QueueFetch = fetch) {
  const { values, positionals } = parseArgs({
    args,
    options: { url: { type: 'string' }, site: { type: 'string' }, help: { type: 'boolean' } },
    allowPositionals: true,
  })
  if (values.help) {
    console.log(usage)
    return
  }
  if (!values.url || !positionals.length) {
    throw new Error(usage)
  }
  const origin = readOrigin(values.url)
  const site = readOrigin(values.site ?? values.url)
  const token = process.env['LEYLINE_WEB_REPLAY_OPERATOR_TOKEN']
  if (!token) {
    throw new Error('Set LEYLINE_WEB_REPLAY_OPERATOR_TOKEN')
  }
  const drafts = await Promise.all(positionals.map(readDraft))
  if (new Set(drafts.map(({ puzzle }) => puzzle.id)).size !== drafts.length) {
    throw new Error('Each draft ID must be unique')
  }
  const checked = []
  for (const draft of drafts) {
    if (checked.length) {
      await Bun.sleep(100) // Scryfall asks clients to space out requests.
    }
    checked.push({ ...draft, cover: await lookupCover(draft.puzzle.cover, fetcher) })
  }

  async function request(path: string, body?: unknown): Promise<unknown> {
    const response = await fetcher(new URL(path, origin), {
      method: body === undefined ? 'GET' : 'PUT',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
    if (!response.ok) {
      const reason = (await response.text()).trim()
      throw new Error(`${path}: ${reason || `HTTP ${response.status}`}`)
    }
    return response.json()
  }

  const queue = PuzzleQueueSchema.parse(await request(`${API}/queue`))
  const byId = new Map(queue.assignments.map(({ id, date }) => [id, date]))
  const requestedDates = checked.flatMap(({ date }) => (date ? [date] : []))
  const taken = new Set([...byId.values(), ...requestedDates])
  const day = new Date(`${queue.date}T00:00:00Z`)
  for (const { puzzle: draft, date: explicitDate, cover } of checked) {
    const { id, ...puzzle } = draft
    let date = explicitDate ?? byId.get(id)
    if (date === undefined) {
      do {
        day.setUTCDate(day.getUTCDate() + 1)
        date = day.toISOString().slice(0, 10)
      } while (taken.has(date))
    }
    const receipt = PuzzleAssignmentSchema.parse(
      await request(`${API}/${id}`, { ...puzzle, cover: cover.name, date }),
    )
    if (receipt.id !== id || receipt.date !== date) {
      throw new Error(`${id}: server did not confirm ${date} UTC`)
    }
    console.log(
      `${receipt.date} UTC  ${id}  ${new URL(`/challenge/${id}`, site)}  ${cover.name}  ${cover.artwork}`,
    )
  }
}

if (import.meta.main) {
  queuePuzzles(process.argv.slice(2)).catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : 'Could not queue the puzzles')
    process.exitCode = 1
  })
}
