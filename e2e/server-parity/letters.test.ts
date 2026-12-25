import { describe, expect, test } from 'bun:test'
import { PARITY_OPERATOR_TOKEN } from './server'
import { expectEmpty, readJson, useServer } from './support'

const { api, signIn, server } = useServer()

const operator = { Authorization: `Bearer ${PARITY_OPERATOR_TOKEN}` }
const text = { title: 'Good news', body: 'Your report is fixed.', flavor: 'Nobody caught me.' }
const sent = (id: string) => `/api/operator/letters/${id}`

const send = (id: string, playerId: string, changes: Record<string, unknown> = {}) =>
  api(sent(id), { method: 'PUT', headers: operator, json: { playerId, ...text, ...changes } })
const withdraw = (id: string) => api(sent(id), { method: 'DELETE', headers: operator })
const read = (id: string, session?: string) =>
  api(`/api/letters/${id}/read`, { method: 'POST', session })
async function unread(session: string) {
  const response = await api('/api/letters', { session })
  expect(response.headers.get('Cache-Control')).toBe('no-store')
  return readJson(response, 'GET /api/letters', '200')
}
async function receipt(id: string) {
  const response = await api(sent(id), { headers: operator })
  return readJson(response, 'GET /api/operator/letters/{id}', '200')
}

describe('letters', () => {
  test('a player gets letters oldest first until each is read', async () => {
    const { token, playerId } = await signIn('letters@example.com')
    expect(await unread(token)).toEqual([])
    // Ids sort against the order they were sent in.
    await expectEmpty(await send('zFirst', playerId), 201)
    await expectEmpty(await send('aSecond', playerId, { title: 'Second' }), 201)
    expect(await unread(token)).toEqual([
      { id: 'zFirst', ...text },
      { id: 'aSecond', ...text, title: 'Second' },
    ])
    expect(await receipt('zFirst')).toMatchObject({ id: 'zFirst', playerId, readAt: null })

    await expectEmpty(await read('zFirst', token), 204)
    const { readAt } = await receipt('zFirst')
    expect(readAt).not.toBeNull()
    await expectEmpty(await read('zFirst', token), 204)
    expect((await receipt('zFirst')).readAt).toBe(readAt)
    expect((await unread(token)).map((letter) => letter.id)).toEqual(['aSecond'])
  })

  test('sending an id again replaces the waiting letter, never a read one', async () => {
    const { token, playerId } = await signIn('letters-again@example.com')
    await expectEmpty(await send('again', playerId), 201)
    await expectEmpty(await send('later', playerId), 201)
    await expectEmpty(await send('again', playerId, { title: 'Better news' }), 200)
    expect((await unread(token)).map((letter) => letter.title)).toEqual(['Better news', text.title])

    const other = await signIn('letters-again-other@example.com')
    await expectEmpty(await send('again', other.playerId), 409)
    expect(await unread(other.token)).toEqual([])

    await expectEmpty(await read('again', token), 204)
    await expectEmpty(await send('again', playerId), 409)
    await expectEmpty(await withdraw('again'), 409)
    expect((await unread(token)).map((letter) => letter.id)).toEqual(['later'])
  })

  test('a withdrawn letter is gone', async () => {
    const { token, playerId } = await signIn('letters-withdrawn@example.com')
    await expectEmpty(await send('withdrawn', playerId), 201)
    await expectEmpty(await withdraw('withdrawn'), 204)
    expect(await unread(token)).toEqual([])
    await expectEmpty(await read('withdrawn', token), 404)
    await expectEmpty(await withdraw('withdrawn'), 404)
    await expectEmpty(await api(sent('withdrawn'), { headers: operator }), 404)
  })

  test("another player neither sees nor marks a player's letter", async () => {
    const owner = await signIn('letters-owner@example.com')
    const other = await signIn('letters-other@example.com')
    const guest = await signIn(`${crypto.randomUUID()}@guest.local`)
    await expectEmpty(await send('private', owner.playerId), 201)
    for (const { token } of [other, guest]) {
      expect(await unread(token)).toEqual([])
      await expectEmpty(await read('private', token), 404)
    }
    await expectEmpty(await api('/api/letters'), 401)
    await expectEmpty(await read('private'), 401)
    for (const origin of ['https://evil.example', 'not a url']) {
      const marked = await api('/api/letters/private/read', {
        method: 'POST',
        session: owner.token,
        headers: { Origin: origin },
      })
      await expectEmpty(marked, 403)
    }
    expect((await unread(owner.token)).map((letter) => letter.id)).toEqual(['private'])
    const own = await api('/api/letters/private/read', {
      method: 'POST',
      session: owner.token,
      headers: { Origin: server().url },
    })
    await expectEmpty(own, 204)
  })

  test('only an operator sends, and only a readable letter to an account', async () => {
    const { token, playerId } = await signIn('letters-operator@example.com')
    await expectEmpty(await send('waiting', playerId), 201)
    for (const headers of [new Headers(), new Headers({ Authorization: 'Bearer wrong' })]) {
      const json = { playerId, ...text, title: 'Changed' }
      await expectEmpty(await api(sent('waiting'), { method: 'PUT', headers, json }), 404)
      await expectEmpty(await api(sent('waiting'), { method: 'DELETE', headers }), 404)
      await expectEmpty(await api(sent('waiting'), { headers }), 404)
    }
    const guest = await signIn(`${crypto.randomUUID()}@guest.local`)
    await expectEmpty(await send('refused', guest.playerId), 404)
    await expectEmpty(await send('refused', crypto.randomUUID()), 404)
    for (const changes of [
      { title: 'x'.repeat(41) },
      { body: 'x'.repeat(241) },
      { flavor: 'x'.repeat(101) },
      { body: '   ' },
      { flavor: undefined },
    ]) {
      expect((await send('refused', playerId, changes)).status).toBe(400)
    }
    expect((await send('bad.id', playerId)).status).toBe(400)
    const untyped = {
      method: 'PUT',
      headers: operator,
      body: JSON.stringify({ playerId, ...text }),
    }
    expect((await api(sent('refused'), untyped)).status).toBe(400)
    expect(await unread(token)).toEqual([{ id: 'waiting', ...text }])
    const longest = { title: 'x'.repeat(40), body: 'x'.repeat(240), flavor: 'x'.repeat(100) }
    await expectEmpty(await send('longest', playerId, longest), 201)
  })
})
