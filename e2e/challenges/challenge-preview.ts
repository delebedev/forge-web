import assert from 'node:assert/strict'
import { Database } from 'bun:sqlite'
import { readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { preview } from 'vite'
import { authoredPuzzle } from '../../server/contract/authored-puzzle'
import { PuzzleCatalogSchema } from '../../server/contract/wire-schemas'
import { startServer, tempStateDir, type ParityServer } from '../server-parity/server'
import { CHALLENGE_PLAYS } from './challenge-plays'

function insertFixtures(stateDir: string) {
  // The running test server has created the empty database. Past dates make these positions public immediately.
  const db = new Database(join(stateDir, 'puzzles.db'), { readwrite: true })
  try {
    const insert = db.prepare(`
      INSERT INTO puzzle (
        id, publish_date, name, mission, description, solution, cover, theme, difficulty,
        sort_order, goal, turns, show_brief, position
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    for (const [index, id] of Object.keys(CHALLENGE_PLAYS).entries()) {
      const text = readFileSync(new URL(`../fixtures/${id}.pzl`, import.meta.url), 'utf8')
      const puzzle = authoredPuzzle(id, text)
      insert.run(
        puzzle.id,
        `2000-01-${String(index + 1).padStart(2, '0')}`,
        puzzle.name,
        puzzle.mission,
        puzzle.description,
        puzzle.solution,
        puzzle.cover,
        puzzle.theme,
        puzzle.difficulty,
        puzzle.order,
        puzzle.goal,
        puzzle.turns,
        Number(puzzle.showBrief),
        puzzle.position,
      )
    }
  } finally {
    db.close()
  }
}

export async function challengePreview() {
  const stateDir = tempStateDir()
  let api: ParityServer | undefined
  try {
    api = await startServer({ stateDir })
    insertFixtures(stateDir)
    const web = await preview({
      preview: { host: '127.0.0.1', port: 0, strictPort: true, proxy: { '/api': api.url } },
    })
    const base = web.resolvedUrls!.local[0]!
    return {
      base,
      async catalog() {
        const response = await fetch(new URL('/api/puzzles', base))
        assert.equal(response.status, 200)
        const catalog = PuzzleCatalogSchema.parse(await response.json())
        assert(catalog.dailyId, 'The fixture catalog has no daily puzzle')
        return { ...catalog, dailyId: catalog.dailyId }
      },
      async close() {
        web.httpServer.close()
        await api?.stop()
        rmSync(stateDir, { recursive: true, force: true })
      },
    }
  } catch (error) {
    await api?.stop()
    rmSync(stateDir, { recursive: true, force: true })
    throw error
  }
}
