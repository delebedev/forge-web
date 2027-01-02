import { expect, test } from 'bun:test'
import { PARITY_OPERATOR_TOKEN } from './server'
import { expectEmpty, readJson, useServer } from './support'

const { api, server } = useServer()
const root = '/api/operator/puzzles'
const headers = { Authorization: `Bearer ${PARITY_OPERATOR_TOKEN}` }

test('the empty catalog works and each dated edit persists independently', async () => {
  const feed = await readJson(await api('/api/puzzles'), 'GET /api/puzzles', '200')
  expect(feed).toMatchObject({ puzzles: [], dailyId: null })
  const id = 'practice-one'
  const published = `/api/puzzles/${id}`
  const put = (json: unknown, name = id) => api(`${root}/${name}`, { method: 'PUT', headers, json })
  const fixture = {
    date: feed.date,
    name: 'Practice',
    mission: 'Win this turn',
    description: 'A starting board.',
    solution: 'Cast Lightning Bolt.',
    cover: 'Lightning Bolt',
    theme: 'Damage',
    difficulty: 'Easy',
    order: 1,
    goal: 'Win',
    turns: 1,
    showBrief: false,
    position:
      '[state]\nActivePlayer=Human\nActivePhase=Main1\nAILife=3\nhumanhand=Lightning Bolt\n',
  }
  await expectEmpty(await api(`${root}/queue`), 404)
  const unauthorized = await api(`${root}/${id}`, { method: 'PUT', json: fixture })
  await expectEmpty(unauthorized, 404)
  expect(unauthorized.headers.get('Cache-Control')).toBe('no-store')
  expect((await put(fixture, 'random')).status).toBe(400)
  const invalid = await put({ ...fixture, turns: 0 })
  expect(invalid.status).toBe(400)
  expect(await invalid.text()).toContain('turns:')
  const invalidBoard = await put({ ...fixture, position: `${fixture.position}HumanLife=oops\n` })
  expect(invalidBoard.status).toBe(400)
  expect(await invalidBoard.text()).toContain('Expected a whole number for HumanLife')
  const past = await put({ ...fixture, date: '2000-01-01' })
  expect(past.status).toBe(409)
  expect(await past.text()).toContain('past')

  const receipt = { id, date: feed.date }
  for (let attempt = 0; attempt < 2; attempt++) {
    expect(await readJson(await put(fixture), 'PUT /api/operator/puzzles/{id}', '200')).toEqual(
      receipt,
    )
  }
  const taken = await put(fixture, 'another-puzzle')
  expect(taken.status).toBe(409)
  expect(await taken.text()).not.toContain(id)
  const move = await put({ ...fixture, date: '9999-01-01' })
  expect(move.status).toBe(409)
  expect(await move.text()).toContain('cannot change its date')
  const corrected = { ...fixture, solution: 'Deal exact damage.' }
  expect((await put(corrected)).status).toBe(200)
  await server().restart()
  const schedule = await readJson(
    await api(`${root}/queue`, { headers }),
    'GET /api/operator/puzzles/queue',
    '200',
  )
  expect(schedule.assignments).toEqual([receipt])
  const open = await readJson(await api(published), 'GET /api/puzzles/{id}', '200')
  expect(open).toEqual({ ...corrected, id })
  await expectEmpty(await api(`${published}/preview`), 404)
  await expectEmpty(await api(`/challenges/${id}.pzl`), 404)

  await expectEmpty(await api(`${root}/${id}`, { method: 'DELETE' }), 404)
  expect((await api(published)).status).toBe(200)
  await expectEmpty(await api(`${root}/${id}`, { method: 'DELETE', headers }), 204)
  await expectEmpty(await api(published), 404)
})
