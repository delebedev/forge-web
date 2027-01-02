import { expect, test } from 'bun:test'
import { openPuzzleDatabase, puzzleRoutes } from './puzzles.ts'
import { serveRoutes } from './platform/http.ts'
import { PuzzleCatalogSchema, PuzzleSchema, type PuzzleContent } from './contract/wire-schemas.ts'

test('the same HTTP server publishes each puzzle at midnight and rotates only published puzzles', async () => {
  let time = Date.parse('2027-01-02T23:59:59.900Z')
  const token = 'local-puzzle-test'
  const db = openPuzzleDatabase(':memory:')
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
  const api = (path: string, options?: RequestInit) => fetch(new URL(path, server.url), options)
  const content: PuzzleContent = {
    name: 'Practice & <warmup>',
    mission: 'Win with "one" attack',
    description: 'Practice the position.',
    solution: 'Cast the spell.',
    cover: 'Mountain',
    theme: 'Practice',
    difficulty: 'Easy',
    order: 1,
    goal: 'Win',
    turns: 1,
    showBrief: false,
    position:
      '[state]\nActivePlayer=Human\nActivePhase=Main1\nAILife=3\nhumanhand=Lightning Bolt\n',
  }
  const save = (id: string, date: string, order: number) =>
    api(`/api/operator/puzzles/${id}`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...content, date, order }),
    })
  const catalog = async () => PuzzleCatalogSchema.parse(await (await api('/api/puzzles')).json())
  const goTo = (date: string) => {
    time = Date.parse(`${date}T00:00:00Z`)
  }
  const previewPath = '/internal/puzzle-preview/practice-one'
  try {
    expect((await save('practice-one', '2027-01-03', 2)).status).toBe(200)
    expect((await save('practice-two', '2027-01-04', 1)).status).toBe(200)
    expect(await catalog()).toMatchObject({ dailyId: null, puzzles: [] })
    for (const path of ['/api/puzzles/practice-one', '/api/puzzles/unknown', previewPath]) {
      const hidden = await api(path)
      expect(hidden.status).toBe(404)
      expect(hidden.headers.get('Cache-Control')).toBe('no-store')
      expect(await hidden.text()).toBe('')
    }

    goTo('2027-01-03')
    expect((await catalog()).dailyId).toBe('practice-one')
    const open = await api('/api/puzzles/practice-one')
    expect(open.headers.get('Cache-Control')).toBe('no-store')
    expect(PuzzleSchema.parse(await open.json())).toEqual({
      ...content,
      id: 'practice-one',
      date: '2027-01-03',
      order: 2,
    })
    const preview = await api(previewPath)
    expect(preview.headers.get('Content-Type')).toStartWith('text/html')
    const head = await preview.text()
    expect(head).toContain('<title>Practice &amp; &lt;warmup&gt; | Forge Web</title>')
    expect(head).toContain(
      'content="Win with &quot;one&quot; attack. A short puzzle you play in your browser."',
    )
    expect(head).not.toMatch(/robots|og:image/)

    goTo('2027-01-04')
    const secondDay = await catalog()
    expect(secondDay.dailyId).toBe('practice-two')
    expect(secondDay.puzzles.map(({ id }) => id)).toEqual(['practice-two', 'practice-one'])
    expect((await api('/api/puzzles/practice-one')).status).toBe(200)
    goTo('2027-01-05')
    const unassigned = await catalog()
    time += 43_200_000
    expect((await catalog()).dailyId).toBe(unassigned.dailyId)
    goTo('2027-01-06')
    expect((await catalog()).dailyId).not.toBe(unassigned.dailyId)
  } finally {
    await server.stop(true)
    db.close()
  }
})
