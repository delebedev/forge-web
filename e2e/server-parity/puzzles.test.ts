import { expect, test } from 'bun:test'
import { join } from 'node:path'
import { PARITY_OPERATOR_TOKEN } from './server'
import { expectEmpty, readJson, useServer } from './support'

const { api, server } = useServer()
const path = '/api/operator/puzzles/queue'
const publicPath = '/api/puzzles'
const headers = { Authorization: `Bearer ${PARITY_OPERATOR_TOKEN}` }
const draft = (id: string) => `/api/operator/puzzles/${id}`
const fixture = `[metadata]
Name:Practice one
Goal:Win
Turns:1
Mission:Win this turn.
Description:A starting board.
Difficulty:Easy
Cover:Lightning Bolt
Theme:Damage
Order:1
Solution:Cast Lightning Bolt.

[state]
ActivePlayer=Human
ActivePhase=Main1
HumanLife=20
AILife=3
humanhand=Lightning Bolt
humanbattlefield=Mountain
`

test('the editor queues two private fixtures with one operation and keeps their dates on retry and restart', async () => {
  const feed = await readJson(await api(publicPath), 'GET /api/puzzles', '200')
  expect(feed.puzzles).toHaveLength(16)
  expect(feed.puzzles.map(({ id }) => id)).toContain(feed.dailyId)
  const preview = await api(`${publicPath}/bolt-at-three-v1/preview`)
  expect(preview.status).toBe(200)
  expect(preview.headers.get('Content-Type')).toStartWith('text/html')
  expect(await preview.text()).toContain('property="og:title" content="Bolt at Three | Forge Web"')
  for (const { id, name } of feed.puzzles) {
    const response = await api(`${publicPath}/${id}`)
    expect(response.status).toBe(200)
    expect(await response.text()).toContain(`Name:${name}`)
  }
  for (const response of [
    await api(path),
    await api(path, { method: 'PUT', json: {} }),
    await api(draft('practice-one'), { method: 'PUT', json: { text: fixture } }),
  ]) {
    await expectEmpty(response, 404)
    expect(response.headers.get('Cache-Control')).toBe('no-store')
  }
  const queue = await readJson(
    await api(path, { headers }),
    'GET /api/operator/puzzles/queue',
    '200',
  )
  for (const [id, text] of [
    ['random', fixture],
    ['bolt-at-three-v1', fixture],
    ['missing-solution', fixture.replace(/^Solution:.*$/m, '')],
    ['repeated-phase', `${fixture}activephase=NotAPhase\n`],
    ['unsupported-goal', fixture.replace('Goal:Win', 'Goal:Destroy Specified Creatures')],
    ['excess-turns', fixture.replace('Turns:1', 'Turns:100')],
    ['invalid-brief', fixture.replace('[state]', 'ShowBrief:maybe\n\n[state]')],
  ] as const) {
    expect((await api(draft(id), { method: 'PUT', headers, json: { text } })).status).toBe(400)
  }

  const first = join(server().stateDir, 'practice-one.pzl')
  const second = join(server().stateDir, 'practice-two.pzl')
  function future(days: number) {
    const date = new Date(`${queue.date}T00:00:00Z`)
    date.setUTCDate(date.getUTCDate() + days)
    return date.toISOString().slice(0, 10)
  }
  await Bun.write(first, fixture)
  await Bun.write(
    second,
    fixture
      .replace('Practice one', 'Practice two')
      .replace('ActivePlayer=Human', 'ActivePlayer=P0'),
  )
  async function publish() {
    const child = Bun.spawn(
      [
        'bun',
        'tools/queue-puzzles.ts',
        '--url',
        server().url,
        `${future(7)}=${first}`,
        `${future(8)}=${second}`,
      ],
      {
        env: { ...process.env, LEYLINE_WEB_REPLAY_OPERATOR_TOKEN: PARITY_OPERATOR_TOKEN },
        stdout: 'pipe',
        stderr: 'pipe',
      },
    )
    const [output, error, status] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ])
    expect(error).toBe('')
    expect(status).toBe(0)
    return output.trim()
  }
  const output = await publish()
  expect(output.split('\n')).toEqual([
    `${future(7)} UTC  practice-one  ${server().url}/challenge/practice-one`,
    `${future(8)} UTC  practice-two  ${server().url}/challenge/practice-two`,
  ])
  const confirmed = await readJson(
    await api(path, { headers }),
    'GET /api/operator/puzzles/queue',
    '200',
  )
  expect(confirmed.assignments.map(({ id }) => id)).toEqual(['practice-one', 'practice-two'])
  const edit = (json: unknown) => api(path, { method: 'PUT', headers, json })
  expect((await edit({ revision: queue.revision, assignments: [] })).status).toBe(409)
  const { assignments, revision } = confirmed
  const date = assignments[0]!.date
  for (const invalid of [
    [
      { id: 'practice-one', date },
      { id: 'practice-two', date },
    ],
    [
      { id: 'practice-one', date },
      { id: 'practice-one', date: assignments[1]!.date },
    ],
    [{ id: 'unknown', date }],
    [{ id: 'bolt-at-three-v1', date }],
    [{ id: 'practice-one', date: '2027-02-30' }],
  ]) {
    expect((await edit({ revision, assignments: invalid })).status).toBe(400)
  }
  for (const id of ['practice-one', 'practice-two', 'no-such-puzzle']) {
    const response = await api(`${publicPath}/${id}`)
    await expectEmpty(response, 404)
    expect(response.headers.get('Cache-Control')).toBe('no-store')
  }
  expect((await readJson(await api(publicPath), 'GET /api/puzzles', '200')).puzzles).toEqual(
    feed.puzzles,
  )
  await server().restart()
  expect(await publish()).toBe(output)
  expect(
    await readJson(await api(path, { headers }), 'GET /api/operator/puzzles/queue', '200'),
  ).toMatchObject({ revision, assignments })
})
