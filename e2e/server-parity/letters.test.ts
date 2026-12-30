import { describe, expect, test } from 'bun:test'
import { PARITY_OPERATOR_TOKEN } from './server'
import { deviceId, expectEmpty, readJson, useServer } from './support'

const { api, signIn, server } = useServer()

const operator = { Authorization: `Bearer ${PARITY_OPERATOR_TOKEN}` }
const text = { title: 'Good news', body: 'Your report is fixed.', flavor: 'Nobody caught me.' }
const sent = (id: string) => `/api/operator/letters/${id}`

type Reader = { session?: string; device?: string }

const sendTo = (id: string, recipient: object, changes: Record<string, unknown> = {}) =>
  api(sent(id), { method: 'PUT', headers: operator, json: { recipient, ...text, ...changes } })
const send = (id: string, playerId: string, changes: Record<string, unknown> = {}) =>
  sendTo(id, { playerId }, changes)
const withdraw = (id: string) => api(sent(id), { method: 'DELETE', headers: operator })
const as = ({ session, device }: Reader) => ({
  session,
  headers: new Headers(device ? { 'X-Device-Id': device } : {}),
})
const readAs = (id: string, reader: Reader) =>
  api(`/api/letters/${id}/read`, { method: 'POST', ...as(reader) })
const read = (id: string, session?: string) => readAs(id, { session })
const unread = (session: string) => inbox({ session })
async function inbox(reader: Reader) {
  const response = await api('/api/letters', as(reader))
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
    expect(await receipt('zFirst')).toMatchObject({
      id: 'zFirst',
      recipient: { playerId },
      expiresAt: null,
      readAt: null,
      state: 'waiting',
    })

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
    expect(await inbox({})).toEqual([])
    await expectEmpty(await read('private'), 404)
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
      const json = { recipient: { playerId }, ...text, title: 'Changed' }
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
      { recipient: undefined, playerId },
      { recipient: {} },
      { recipient: { playerId, deviceId: deviceId() } },
      { recipient: { deviceId: 'not-an-id' } },
      { expiresAt: 'tomorrow' },
      { expiresAt: '2026-01-01T00:00:00Z' },
    ]) {
      expect((await send('refused', playerId, changes)).status).toBe(400)
    }
    expect((await send('bad.id', playerId)).status).toBe(400)
    const untyped = {
      method: 'PUT',
      headers: operator,
      body: JSON.stringify({ recipient: { playerId }, ...text }),
    }
    expect((await api(sent('refused'), untyped)).status).toBe(400)
    expect(await unread(token)).toEqual([{ id: 'waiting', ...text }])
    const longest = { title: 'x'.repeat(40), body: 'x'.repeat(240), flavor: 'x'.repeat(100) }
    await expectEmpty(await send('longest', playerId, longest), 201)
  })

  test('a browser gets its own letters signed out, and nobody else does', async () => {
    const [device, stranger] = [deviceId(), deviceId()]
    await expectEmpty(await sendTo('browser', { deviceId: device.toUpperCase() }), 201)
    expect(await inbox({ device })).toEqual([{ id: 'browser', ...text }])
    expect(await receipt('browser')).toMatchObject({ recipient: { deviceId: device } })
    await expectEmpty(await sendTo('browser', { deviceId: stranger }), 409)

    const { token } = await signIn('letters-stranger@example.com')
    for (const reader of [{ device: stranger }, { session: token }, {}]) {
      expect(await inbox(reader)).toEqual([])
      await expectEmpty(await readAs('browser', reader), 404)
    }
    expect((await api('/api/letters', as({ device: 'not-an-id' }))).status).toBe(400)

    await expectEmpty(await readAs('browser', { device }), 204)
    expect(await inbox({ device })).toEqual([])
    expect((await receipt('browser')).state).toBe('read')
  })

  test("signing in adds the account's letters to the browser's, signing out takes them away", async () => {
    const device = deviceId()
    const first = await signIn('letters-first@example.com')
    const second = await signIn('letters-second@example.com')
    await expectEmpty(await send('zAccount', first.playerId), 201)
    await expectEmpty(await sendTo('yBrowser', { deviceId: device }), 201)
    await expectEmpty(await send('xAccount', first.playerId), 201)
    const ids = async (reader: Reader) => (await inbox(reader)).map((letter) => letter.id)

    expect(await ids({ device })).toEqual(['yBrowser'])
    expect(await ids({ device, session: first.token })).toEqual([
      'zAccount',
      'yBrowser',
      'xAccount',
    ])
    expect(await ids({ device, session: second.token })).toEqual(['yBrowser'])
    expect(await ids({ device: deviceId(), session: first.token })).toEqual([
      'zAccount',
      'xAccount',
    ])

    // Signed out between getting the letter and opening it.
    await expectEmpty(await readAs('zAccount', { device }), 404)
    await expectEmpty(await readAs('yBrowser', { device, session: second.token }), 204)
    expect(await ids({ device, session: first.token })).toEqual(['zAccount', 'xAccount'])
  })

  test('an expired letter is not delivered', async () => {
    const device = deviceId()
    const expiresAt = new Date(Date.now() + 1_000).toISOString()
    await expectEmpty(await sendTo('expiring', { deviceId: device }, { expiresAt }), 201)
    expect((await receipt('expiring')).state).toBe('waiting')
    await Bun.sleep(1_100)
    expect(await inbox({ device })).toEqual([])
    expect(await receipt('expiring')).toMatchObject({ state: 'expired', readAt: null })
    await expectEmpty(await withdraw('expiring'), 204)
  })
})
