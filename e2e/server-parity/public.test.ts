import { describe, expect, test } from 'bun:test'
import { expectEmpty, expectText, readJson, useServer } from './support'

const { api, signIn, server } = useServer()

describe('retired roadmap', () => {
  test('its API routes answer 404', async () => {
    await expectEmpty(await api('/api/roadmap'), 404)
    await expectEmpty(await api('/api/roadmap/play-stability/vote', { method: 'PUT' }), 404)
    await expectEmpty(await api('/api/roadmap/play-stability/vote', { method: 'DELETE' }), 404)
  })
})

describe('card images', () => {
  test('redirects to the card artwork', async () => {
    const response = await api('/api/public/cards/image?name=Lightning%20Bolt')
    expect(response.status).toBe(302)
    expect(response.headers.get('Cache-Control')).toBe('public, max-age=86400')
    expect(response.headers.get('Location')).toMatch(
      /^https:\/\/cards\.scryfall\.io\/normal\/front\/.+\.jpg/,
    )
    const crop = await api('/api/public/cards/image?name=Lightning%20Bolt&version=art_crop')
    expect(crop.status).toBe(302)
    expect(crop.headers.get('Location')).toMatch(/^https:\/\/cards\.scryfall\.io\/art_crop\//)
  })

  test('an unknown card is not found and a missing name is a text 400', async () => {
    const missing = await api('/api/public/cards/image?name=No%20Such%20Parity%20Card')
    await expectEmpty(missing, 404)
    expect(missing.headers.get('Cache-Control')).toBeNull()
    await expectText(await api('/api/public/cards/image'), 400, 'name is required')
    await expectText(await api('/api/public/cards/image?name=%20'), 400, 'name is required')
  })
})

describe('a restart', () => {
  test('keeps sessions', async () => {
    const player = await signIn('restart@example.com')
    await server().restart()
    expect(
      await readJson(
        await api('/api/auth/me', { session: player.token }),
        'GET /api/auth/me',
        '200',
      ),
    ).toEqual({ playerId: player.playerId, guest: false })
  })
})
