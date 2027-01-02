import { expect, test } from 'bun:test'
import { join } from 'node:path'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { openPuzzleDatabase, puzzleRoutes } from './puzzles.ts'
import { serveRoutes } from './platform/http.ts'
import {
  PuzzleCatalogSchema,
  PuzzleDraftReceiptSchema,
  PuzzleQueueSchema,
} from './contract/wire-schemas.ts'

const fixture = `[metadata]
Name:Private practice & <warmup>
Goal:Win
Turns:1
Mission:Win with "one" attack
Description:Practice the position.
Difficulty:Easy
Cover:Mountain
Theme:Practice
Order:30
Solution:Cast the spell.

[state]
ActivePlayer=Human
ActivePhase=Main1
HumanLife=20
AILife=3
humanhand=Lightning Bolt
humanbattlefield=Mountain
`

test('the same process hides a draft, publishes it at UTC midnight and keeps it playable after its day', async () => {
  const state = mkdtempSync(join(tmpdir(), 'forge-web-puzzle-clock-'))
  const token = 'local-puzzle-test'
  let time = Date.parse('2027-01-02T23:59:59.100Z')
  const date = '2027-01-03'
  const id = 'private-practice'
  const queuePath = '/api/operator/puzzles/queue'
  const db = openPuzzleDatabase(join(state, 'puzzles.db'))
  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    ...serveRoutes(
      puzzleRoutes(db, token, () => time),
      {
        release: 'test',
        trustProxyHeaders: false,
        playerOf: () => null,
      },
    ),
  })
  const api = (route: string) => fetch(new URL(route, server.url))
  const put = (route: string, body: unknown) =>
    fetch(new URL(route, server.url), {
      method: 'PUT',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
  const draftPath = `/api/operator/puzzles/${id}`
  const directPath = `/api/puzzles/${id}`
  const previewPath = `${directPath}/preview`
  const expectHiddenPreview = async (path: string) => {
    const response = await api(path)
    expect(response.status).toBe(404)
    expect(response.headers.get('Cache-Control')).toBe('no-store')
    expect(await response.text()).toBe('')
  }
  const readCatalog = async () => {
    const response = await api('/api/puzzles')
    return PuzzleCatalogSchema.parse(await response.json())
  }
  try {
    const before = await readCatalog()
    expect(before.puzzles).toHaveLength(16)
    const draft = await put(draftPath, { text: fixture })
    expect(draft.status).toBe(200)
    const { revision } = PuzzleDraftReceiptSchema.parse(await draft.json())
    expect((await api(directPath)).status).toBe(404)
    await expectHiddenPreview(previewPath)
    await expectHiddenPreview('/api/puzzles/unknown-practice/preview')

    const scheduled = await put(queuePath, { revision, assignments: [{ id, date }] })
    expect(scheduled.status).toBe(200)
    const queue = PuzzleQueueSchema.parse(await scheduled.json())
    const catalog = await api('/api/puzzles')
    expect(catalog.headers.get('Cache-Control')).toBe('no-store')
    expect(await catalog.json()).toEqual(before)
    const hidden = await api(directPath)
    expect(hidden.status).toBe(404)
    expect(hidden.headers.get('Cache-Control')).toBe('no-store')
    expect(await hidden.text()).toBe('')
    await expectHiddenPreview(previewPath)

    time = Date.parse(`${date}T00:00:00Z`)
    expect(await readCatalog()).toMatchObject({
      date,
      dailyId: id,
      puzzles: expect.arrayContaining([
        {
          id,
          name: 'Private practice & <warmup>',
          mission: 'Win with "one" attack',
          cover: 'Mountain',
          theme: 'Practice',
          difficulty: 'Easy',
        },
      ]),
    })
    const published = await api(directPath)
    expect(published.status).toBe(200)
    expect(published.headers.get('Cache-Control')).toBe('public, max-age=60, must-revalidate')
    expect(await published.text()).toBe(fixture)
    const preview = await api(previewPath)
    expect(preview.status).toBe(200)
    expect(preview.headers.get('Cache-Control')).toBe('no-store')
    const head = await preview.text()
    expect(head).toContain('<title>Private practice &amp; &lt;warmup&gt; | Forge Web</title>')
    expect(head).toContain(
      'property="og:title" content="Private practice &amp; &lt;warmup&gt; | Forge Web"',
    )
    expect(head).toContain(
      'name="description" content="Win with &quot;one&quot; attack. A short puzzle you play in your browser."',
    )
    expect(head).toContain('name="robots" content="noindex, follow"')
    expect(head).toEndWith('<!--forge-puzzle-head-complete-->')
    expect(head).not.toContain(fixture)
    expect(
      (await put(draftPath, { text: fixture.replace('Private practice', 'Changed') })).status,
    ).toBe(409)
    expect(
      (
        await put(queuePath, {
          revision: queue.revision,
          assignments: [{ id, date: '2027-01-04' }],
        })
      ).status,
    ).toBe(409)
    time = Date.parse('2027-01-04T00:00:00Z')
    const unassigned = await readCatalog()
    expect(unassigned.date).toBe('2027-01-04')
    expect(unassigned.puzzles.map((puzzle) => puzzle.id)).toContain(unassigned.dailyId)
    time += 43_200_000
    expect(await readCatalog()).toEqual({ ...unassigned, asOf: new Date(time).toISOString() })
    expect(await (await api(directPath)).text()).toBe(fixture)
  } finally {
    await server.stop(true)
    db.close()
    rmSync(state, { recursive: true, force: true })
  }
})
