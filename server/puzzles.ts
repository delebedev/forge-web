import { Database } from 'bun:sqlite'
import { pageMeta, PUZZLE_HEAD_COMPLETE, renderHead } from '../client/src/app/seo.ts'
import { isOperator } from './auth/routes.ts'
import { authoredPuzzle, isAuthoredPuzzleId } from './contract/authored-puzzle.ts'
import {
  SavePuzzleDraftInputSchema,
  SavePuzzleQueueInputSchema,
  type PuzzleCard,
  type PuzzleCatalog,
  type PuzzleQueue,
} from './contract/wire-schemas.ts'
import { writeTransaction } from './platform/db.ts'
import {
  BadRequest,
  MalformedBody,
  empty,
  json,
  readJson,
  text,
  type Handler,
  type Routes,
} from './platform/http.ts'
import { puzzleSeed } from './puzzle-seed.ts'

const DAY_MS = 86_400_000
const CACHE_SECONDS = 60
const utcDate = (ms: number) => new Date(ms).toISOString().slice(0, 10)
const conflict = (message: string) => text(409, message)

export function openPuzzleDatabase(path: string) {
  const db = new Database(path, { create: true, strict: true })
  try {
    db.exec('PRAGMA busy_timeout = 100')
    writeTransaction(db, () => {
      if (db.query<{ user_version: number }, []>('PRAGMA user_version').get()?.user_version === 1) {
        return
      }
      db.exec(`
        CREATE TABLE puzzle (
          id TEXT PRIMARY KEY NOT NULL,
          text TEXT NOT NULL,
          card TEXT NOT NULL,
          practice_order INTEGER NOT NULL,
          date TEXT UNIQUE,
          seeded INTEGER NOT NULL DEFAULT 0
        );
        CREATE TABLE queue_revision (singleton INTEGER PRIMARY KEY, revision INTEGER NOT NULL);
        INSERT INTO queue_revision VALUES (1, 0);
      `)
      const insert = db.query(
        'INSERT INTO puzzle (id, text, card, practice_order, seeded) VALUES (?, ?, ?, ?, 1)',
      )
      for (const [id, text] of Object.entries(puzzleSeed)) {
        const { card, order } = catalogCard(id, text)
        insert.run(id, text, JSON.stringify(card), order)
      }
      db.exec('PRAGMA user_version = 1')
    })
    return db
  } catch (error) {
    db.close()
    throw error
  }
}

function catalogCard(id: string, fixture: string): { card: PuzzleCard; order: number } {
  const { name, mission, cover, theme, difficulty, order } = authoredPuzzle(id, fixture)
  return { card: { id, name, mission, cover, theme, difficulty }, order }
}

function revision(db: Database): number {
  return db.query<{ revision: number }, []>('SELECT revision FROM queue_revision').get()!.revision
}

function bumpRevision(db: Database): number {
  return db
    .query<{ revision: number }, []>(
      'UPDATE queue_revision SET revision = revision + 1 RETURNING revision',
    )
    .get()!.revision
}

function readQueue(db: Database, date: string): PuzzleQueue {
  return {
    date,
    revision: revision(db),
    assignments: db
      .query<PuzzleQueue['assignments'][number], []>(
        'SELECT id, date FROM puzzle WHERE date IS NOT NULL ORDER BY date',
      )
      .all(),
  }
}

export function puzzleRoutes(db: Database, operatorToken: string, now = () => Date.now()): Routes {
  const findPublished = db.query<{ text: string; card: string }, [string, string]>(
    'SELECT text, card FROM puzzle WHERE id = ? AND (seeded = 1 OR date <= ?)',
  )
  const published = (id: string, date: string) =>
    isAuthoredPuzzleId(id) ? findPublished.get(id, date) : null

  const publicRead =
    (handler: (id: string, date: string, time: number) => Response): Handler =>
    (ctx) => {
      ctx.headers.set('Cache-Control', 'no-store')
      const time = now()
      const id = ctx.params['id'] ?? ''
      const response = handler(id, utcDate(time), time)
      if (id && response.ok) {
        const seconds = Math.floor((DAY_MS - (time % DAY_MS)) / 1000)
        ctx.headers.set(
          'Cache-Control',
          `public, max-age=${Math.min(CACHE_SECONDS, seconds)}, must-revalidate`,
        )
      }
      return response
    }

  const operator =
    (handler: Handler): Handler =>
    async (ctx) => {
      ctx.headers.set('Cache-Control', 'no-store')
      if (!isOperator(ctx, operatorToken)) {
        return empty(404)
      }
      try {
        return await handler(ctx)
      } catch (error) {
        if (error instanceof MalformedBody) {
          throw new BadRequest('Invalid puzzle request')
        }
        throw error
      }
    }

  return {
    '/api/puzzles': {
      GET: publicRead((_id, date, time) => {
        const rows = db
          .query<{ id: string; date: string; card: string }, [string]>(
            'SELECT id, date, card FROM puzzle WHERE seeded = 1 OR date <= ? ORDER BY practice_order, id',
          )
          .all(date)
        const catalog: PuzzleCatalog = {
          date,
          asOf: new Date(time).toISOString(),
          dailyId:
            rows.find((row) => row.date === date)?.id ??
            rows[Math.floor(time / DAY_MS) % rows.length]!.id,
          puzzles: rows.map(({ card }) => JSON.parse(card) as PuzzleCard),
        }
        return json(catalog)
      }),
    },
    '/api/puzzles/:id': {
      GET: publicRead((id, date) => {
        const puzzle = published(id, date)
        return puzzle ? text(200, puzzle.text) : empty(404)
      }),
    },
    '/api/puzzles/:id/preview': {
      GET: (ctx) => {
        ctx.headers.set('Cache-Control', 'no-store')
        const puzzle = published(ctx.params['id'] ?? '', utcDate(now()))
        if (!puzzle) {
          return empty(404)
        }
        const head = renderHead(pageMeta('browser-challenge', JSON.parse(puzzle.card)))
        return new Response(head + PUZZLE_HEAD_COMPLETE, {
          headers: { 'Content-Type': 'text/html; charset=UTF-8' },
        })
      },
    },
    '/api/operator/puzzles/:id': {
      PUT: operator(async (ctx) => {
        const id = ctx.params['id'] ?? ''
        const draft = await readJson(ctx, SavePuzzleDraftInputSchema)
        const { card, order } = (() => {
          try {
            return catalogCard(id, draft.text)
          } catch (error) {
            throw new BadRequest((error as Error).message)
          }
        })()
        return writeTransaction(db, () => {
          const current = revision(db)
          if (draft.revision !== undefined && draft.revision !== current) {
            return conflict('Puzzle queue changed; read it again')
          }
          const previous = db
            .query<{ date: string | null; text: string; seeded: number }, [string]>(
              'SELECT date, text, seeded FROM puzzle WHERE id = ?',
            )
            .get(id)
          if (previous?.seeded) {
            throw new BadRequest('Invalid or reserved puzzle ID')
          }
          if (previous?.text === draft.text) {
            return json({ revision: current })
          }
          if (previous?.date && previous.date <= utcDate(now())) {
            return conflict('Published puzzles cannot be changed')
          }
          db.query(
            `
            INSERT INTO puzzle (id, text, card, practice_order) VALUES (?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET text=excluded.text, card=excluded.card, practice_order=excluded.practice_order
          `,
          ).run(id, draft.text, JSON.stringify(card), order)
          return json({ revision: bumpRevision(db) })
        })
      }),
    },
    '/api/operator/puzzles/queue': {
      GET: operator(() => {
        return json(db.transaction(() => readQueue(db, utcDate(now())))())
      }),
      PUT: operator(async (ctx) => {
        const edit = await readJson(ctx, SavePuzzleQueueInputSchema)
        return writeTransaction(db, () => {
          const date = utcDate(now())
          const queue = readQueue(db, date)
          if (queue.revision !== edit.revision) {
            return conflict('Puzzle queue changed; read it again')
          }
          const published = new Set(
            queue.assignments.filter((item) => item.date <= date).map((item) => item.id),
          )
          const ids = new Set<string>()
          const dates = new Set<string>()
          const exists = db.query('SELECT 1 FROM puzzle WHERE id = ? AND seeded = 0')
          for (const item of edit.assignments) {
            if (ids.has(item.id) || dates.has(item.date)) {
              throw new BadRequest('Each puzzle ID and date may appear only once')
            }
            if (item.date <= date || published.has(item.id)) {
              return conflict('Only future dates and unpublished puzzles may be assigned')
            }
            if (!isAuthoredPuzzleId(item.id) || !exists.get(item.id)) {
              throw new BadRequest('A queue entry must name an authored draft')
            }
            dates.add(item.date)
            ids.add(item.id)
          }
          const previous = queue.assignments.filter((item) => item.date > date)
          const next = new Map(edit.assignments.map((item) => [item.id, item.date]))
          if (
            previous.length !== next.size ||
            previous.some((item) => next.get(item.id) !== item.date)
          ) {
            db.query('UPDATE puzzle SET date = NULL WHERE date > ?').run(date)
            const assign = db.query('UPDATE puzzle SET date = ? WHERE id = ?')
            for (const item of edit.assignments) {
              assign.run(item.date, item.id)
            }
            bumpRevision(db)
          }
          return json(readQueue(db, date))
        })
      }),
    },
  }
}
