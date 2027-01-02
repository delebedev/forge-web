import { Database } from 'bun:sqlite'
import { renderPuzzlePreview } from '../client/src/app/seo.ts'
import { isOperator } from './auth/routes.ts'
import { isAuthoredPuzzleId } from './contract/authored-puzzle.ts'
import {
  SavePuzzleInputSchema,
  type Puzzle,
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

const DAY_MS = 86_400_000
const utcDate = (ms: number) => new Date(ms).toISOString().slice(0, 10)

export function openPuzzleDatabase(path: string) {
  const db = new Database(path, { create: true, strict: true })
  try {
    db.exec(`
      PRAGMA busy_timeout = 100;
      CREATE TABLE IF NOT EXISTS puzzle (
        id TEXT PRIMARY KEY NOT NULL,
        publish_date TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        mission TEXT NOT NULL,
        description TEXT NOT NULL,
        solution TEXT NOT NULL,
        cover TEXT NOT NULL,
        theme TEXT NOT NULL,
        difficulty TEXT NOT NULL,
        sort_order INTEGER NOT NULL,
        goal TEXT NOT NULL,
        turns INTEGER NOT NULL,
        show_brief INTEGER NOT NULL,
        position TEXT NOT NULL
      ) STRICT;
    `)
    return db
  } catch (error) {
    db.close()
    throw error
  }
}

type Assignment = PuzzleQueue['assignments'][number]
type Row = Omit<Puzzle, 'showBrief'> & { showBrief: number }
const cardColumns = 'id, name, mission, cover, theme, difficulty'
const detailColumns = `${cardColumns}, publish_date AS date, sort_order AS "order",
  description, solution, goal, turns, show_brief AS showBrief, position`

function noStore(handler: Handler): Handler {
  return (ctx) => {
    ctx.headers.set('Cache-Control', 'no-store')
    return handler(ctx)
  }
}

export function puzzleRoutes(db: Database, operatorToken: string, now = () => Date.now()): Routes {
  const cards = db.query<PuzzleCard & { date: string }, [string]>(
    `SELECT ${cardColumns}, publish_date AS date FROM puzzle
    WHERE publish_date <= ? ORDER BY sort_order, id`,
  )
  const published = db.query<Row, [string, string]>(
    `SELECT ${detailColumns} FROM puzzle WHERE id = ? AND publish_date <= ?`,
  )
  const byId = db.query<Row, [string]>(`SELECT ${detailColumns} FROM puzzle WHERE id = ?`)
  const onDate = db.query<{ id: string }, [string]>('SELECT id FROM puzzle WHERE publish_date = ?')
  const save = db.query<never, Row>(`
    INSERT INTO puzzle (id, publish_date, name, mission, description, solution, cover,
      theme, difficulty, sort_order, goal, turns, show_brief, position)
    VALUES ($id, $date, $name, $mission, $description, $solution, $cover,
      $theme, $difficulty, $order, $goal, $turns, $showBrief, $position)
    ON CONFLICT(id) DO UPDATE SET publish_date = excluded.publish_date, name = excluded.name,
      mission = excluded.mission, description = excluded.description, solution = excluded.solution,
      cover = excluded.cover, theme = excluded.theme, difficulty = excluded.difficulty,
      sort_order = excluded.sort_order, goal = excluded.goal, turns = excluded.turns,
      show_brief = excluded.show_brief, position = excluded.position
  `)
  const operator = (handler: Handler) =>
    noStore(async (ctx) => {
      if (!isOperator(ctx, operatorToken)) {
        return empty(404)
      }
      try {
        return await handler(ctx)
      } catch (error) {
        if (error instanceof MalformedBody) {
          throw new BadRequest(error.message)
        }
        throw error
      }
    })
  const readPublished: (respond: (row: Row) => Response) => Handler = (respond) =>
    noStore((ctx) => {
      const row = published.get(ctx.params['id'] ?? '', utcDate(now()))
      return row ? respond(row) : empty(404)
    })

  return {
    '/api/puzzles': {
      GET: noStore(() => {
        const time = now()
        const date = utcDate(time)
        const rows = cards.all(date)
        const catalog: PuzzleCatalog = {
          date,
          asOf: new Date(time).toISOString(),
          dailyId:
            rows.find((row) => row.date === date)?.id ??
            rows[Math.floor(time / DAY_MS) % rows.length]?.id ??
            null,
          puzzles: rows.map(({ date: _date, ...card }) => card),
        }
        return json(catalog)
      }),
    },
    '/api/puzzles/:id': {
      GET: readPublished((row) => {
        const puzzle: Puzzle = { ...row, showBrief: Boolean(row.showBrief) }
        return json(puzzle)
      }),
    },
    '/internal/puzzle-preview/:id': {
      GET: readPublished(
        (row) =>
          new Response(renderPuzzlePreview(row), {
            headers: { 'Content-Type': 'text/html; charset=UTF-8' },
          }),
      ),
    },
    '/api/operator/puzzles/:id': {
      PUT: operator(async (ctx) => {
        const id = ctx.params['id'] ?? ''
        if (!isAuthoredPuzzleId(id)) {
          throw new BadRequest('Invalid or reserved puzzle ID')
        }
        const puzzle = await readJson(ctx, SavePuzzleInputSchema)
        const { date } = puzzle
        return writeTransaction(db, () => {
          const today = utcDate(now())
          const previous = byId.get(id)
          if (date !== previous?.date) {
            if (previous && previous.date <= today) {
              return text(409, 'A published puzzle cannot change its date')
            }
            if (date < today) {
              return text(409, 'The date is in the past')
            }
            if (onDate.get(date)) {
              return text(409, 'The date is already taken')
            }
          }
          const row: Row = { ...puzzle, id, showBrief: Number(puzzle.showBrief) }
          if (
            !previous ||
            Object.keys(row).some((key) => row[key as keyof Row] !== previous[key as keyof Row])
          ) {
            save.run(row)
          }
          return json({ id, date } satisfies Assignment)
        })
      }),
      DELETE: operator((ctx) => {
        db.run('DELETE FROM puzzle WHERE id = ?', [ctx.params['id'] ?? ''])
        return empty(204)
      }),
    },
    '/api/operator/puzzles/queue': {
      GET: operator(() =>
        json({
          date: utcDate(now()),
          assignments: db
            .query<Assignment, []>(
              'SELECT id, publish_date AS date FROM puzzle ORDER BY publish_date',
            )
            .all(),
        } satisfies PuzzleQueue),
      ),
    },
  }
}
