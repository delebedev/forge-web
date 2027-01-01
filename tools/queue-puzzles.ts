import { basename, extname } from 'node:path'
import { parseArgs } from 'node:util'
import type { z } from 'zod'
import { authoredPuzzle } from '../server/contract/authored-puzzle.ts'
import {
  PuzzleDateSchema,
  PuzzleDraftReceiptSchema,
  PuzzleQueueSchema,
  type PuzzleQueue,
} from '../server/contract/wire-schemas.ts'

const QUEUE = '/api/operator/puzzles/queue'
const REQUEST_TIMEOUT_MS = 10_000
const usage =
  'Usage: bun tools/queue-puzzles.ts --url <operator-origin> [--site <public-origin>] [YYYY-MM-DD=]draft.pzl ...'

type Draft = { id: string; text: string; date?: string }

function plan(queue: PuzzleQueue, drafts: Draft[]) {
  const byId = new Map(queue.assignments.map(({ id, date }) => [id, date]))
  const taken = new Set(byId.values())
  for (const { id, date } of drafts) {
    if (date === undefined || byId.get(id) === date) {
      continue
    }
    if (byId.has(id)) {
      throw new Error(`${id} already has ${byId.get(id)} UTC; edit the queue to move it`)
    }
    if (date <= queue.date || taken.has(date)) {
      throw new Error(`${date} UTC is not a free future date`)
    }
    taken.add(date)
    byId.set(id, date)
  }
  const day = new Date(`${queue.date}T00:00:00Z`)
  let date = queue.date
  for (const { id } of drafts) {
    if (byId.has(id)) {
      continue
    }
    while (date === queue.date || taken.has(date)) {
      day.setUTCDate(day.getUTCDate() + 1)
      date = day.toISOString().slice(0, 10)
    }
    taken.add(date)
    byId.set(id, date)
  }
  return Array.from(byId, ([id, date]) => ({ id, date })).filter((item) => item.date > queue.date)
}

async function readDraft(argument: string): Promise<Draft> {
  const match = /^(\d{4}-\d{2}-\d{2})=(.+)$/.exec(argument)
  const file = match?.[2] ?? argument
  const date = match && PuzzleDateSchema.parse(match[1])
  if (extname(file) !== '.pzl') {
    throw new Error('Expected [YYYY-MM-DD=]draft.pzl')
  }
  const id = basename(file, '.pzl')
  const text = await Bun.file(file).text()
  try {
    authoredPuzzle(id, text)
  } catch (error) {
    throw new Error(`${id}: ${(error as Error).message}`)
  }
  return { id, text, ...(date && { date }) }
}

function readOrigin(url: string): URL {
  const origin = new URL(url)
  if (
    !(
      origin.protocol === 'https:' ||
      (origin.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname))
    ) ||
    origin.username ||
    origin.password ||
    origin.pathname !== '/' ||
    origin.search ||
    origin.hash
  ) {
    throw new Error('Use an HTTPS origin or loopback HTTP origin without a path or credentials')
  }
  return origin
}

async function main() {
  const { values, positionals } = parseArgs({
    args: process.argv.slice(2),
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
  if (new Set(drafts.map(({ id }) => id)).size !== drafts.length) {
    throw new Error('Each draft ID must be unique')
  }
  async function request<S extends z.ZodType>(
    path: string,
    schema: S,
    body?: unknown,
  ): Promise<z.output<S>> {
    const response = await fetch(new URL(path, origin), {
      method: body === undefined ? 'GET' : 'PUT',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
    if (!response.ok) {
      throw new Error(
        `${path}: HTTP ${response.status}; check access or reread the queue before retrying`,
      )
    }
    return schema.parse(await response.json())
  }

  const queue = await request(QUEUE, PuzzleQueueSchema)
  const assignments = plan(queue, drafts)
  let revision = queue.revision
  for (const { id, text } of drafts) {
    ;({ revision } = await request(`/api/operator/puzzles/${id}`, PuzzleDraftReceiptSchema, {
      text,
      revision,
    }))
  }
  await request(QUEUE, PuzzleQueueSchema, { revision, assignments })
  const confirmed = await request(QUEUE, PuzzleQueueSchema)
  const expected = new Map([...queue.assignments, ...assignments].map(({ id, date }) => [id, date]))
  const dates = drafts.map(({ id }) => {
    const date = confirmed.assignments.find((item) => item.id === id)?.date
    if (date === undefined || date !== expected.get(id)) {
      throw new Error('The queue changed before confirmation; reread it before retrying')
    }
    return { id, date }
  })
  for (const { id, date } of dates) {
    console.log(`${date} UTC  ${id}  ${new URL(`/challenge/${id}`, site)}`)
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Could not queue the puzzles')
  process.exitCode = 1
})
