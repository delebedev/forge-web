import { afterEach, describe, expect, setSystemTime, test } from 'bun:test'
import { fileURLToPath } from 'node:url'
import { starterDecks } from '../content/decks/bun-starter-decks.ts'
import { parseStarterDeck } from '../content/decks/starter-decks.ts'
import { DeckStore, OUT_OF_DATE_DECK_SAVE, validateDeck, type DeckRequest } from './decks.ts'
import { TEST_LOGIN_CODE, testDatabase, testServer } from './test/test-support.ts'

let server: ReturnType<typeof testServer>
afterEach(() => server?.stop())

const deck = (playerId: string, overrides: Partial<DeckRequest> = {}): DeckRequest => ({
  playerId,
  name: 'Commander deck',
  format: 'Commander',
  mainDeck: [{ cardName: 'Mountain', quantity: 99 }],
  sideboard: [],
  commandZone: [{ cardName: 'Krenko, Mob Boss', quantity: 1 }],
  ...overrides,
})

test('renaming a deck advances its saved timestamp', () => {
  const db = testDatabase()
  const decks = new DeckStore(db)
  const time = () => (db.query('SELECT updated_at AS at FROM decks').get() as { at: string }).at
  const created = new Date('2026-01-01T10:00:00Z')
  const renamed = new Date('2026-01-01T10:05:00Z')
  try {
    setSystemTime(created)
    const saved = decks.create('p1', deck('p1'))
    expect(time()).toBe(created.toISOString())
    setSystemTime(renamed)
    decks.update('p1', saved.id, deck('p1', { name: 'Renamed' }))
    expect(time()).toBe(renamed.toISOString())
  } finally {
    setSystemTime()
  }
})

describe('deck routes', () => {
  test('rejected saves report every error and leave the saved deck unchanged', async () => {
    server = testServer()
    const { cookie, playerId } = await server.signIn()
    const saved = await (await server.post('/api/decks', deck(playerId), { Cookie: cookie })).json()
    const invalid = deck(playerId, { name: '', format: 'Pauper' })
    for (const rejected of [
      await server.post('/api/decks', invalid, { Cookie: cookie }),
      await server.request(`/api/decks/${saved.id}`, {
        method: 'PUT',
        headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify(invalid),
      }),
    ]) {
      expect(rejected.status).toBe(400)
      expect(await rejected.json()).toEqual({
        errors: ['Deck name must be 1 to 200 characters.', 'Unsupported deck format: Pauper'],
      })
    }
    expect(
      await (await server.request('/api/decks', { headers: { Cookie: cookie } })).json(),
    ).toEqual([saved])
  })

  test('a save from an older page shape asks for a reload before checking the session', async () => {
    server = testServer()
    const response = await server.post('/api/decks', { name: 'Old shape', cards: [] })
    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({ errors: [OUT_OF_DATE_DECK_SAVE] })
  })

  test('a save based on an older deck leaves the newer one and returns it', async () => {
    server = testServer()
    const { cookie, playerId } = await server.signIn()
    const saved = await (await server.post('/api/decks', deck(playerId), { Cookie: cookie })).json()
    const put = (name: string, replaces: unknown) =>
      server!.request(`/api/decks/${saved.id}`, {
        method: 'PUT',
        headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...deck(playerId, { name }), replaces }),
      })
    expect((await put('First tab', saved)).status).toBe(200)
    const late = await put('Second tab', saved)
    expect(late.status).toBe(409)
    const newer = await late.json()
    expect(newer.name).toBe('First tab')
    // The same save again is not a conflict: its answer may have been lost.
    expect((await put('First tab', saved)).status).toBe(200)
    expect((await put('Second tab', newer)).status).toBe(200)
  })

  test('a deck sent again under the id the page chose is made once', async () => {
    server = testServer()
    const ann = await server.signIn()
    const bob = await server.signIn()
    const put = (id: string, { cookie, playerId }: typeof ann, body: object) =>
      server!.request(`/api/decks/${id}`, {
        method: 'PUT',
        headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...deck(playerId), ...body }),
      })
    const id = crypto.randomUUID()
    const sent = { replaces: deck(ann.playerId), create: true }
    expect((await put(id, ann, { replaces: sent.replaces })).status).toBe(404)
    expect((await put('pasted:0123456789abcdef', ann, sent)).status).toBe(404)
    for (let time = 0; time < 2; time++) {
      const saved = await put(id, ann, sent)
      expect(saved.status).toBe(200)
      expect(await saved.json()).toMatchObject({ id, playerId: ann.playerId })
    }
    expect((await put(id, ann, { ...sent, name: 'Renamed' })).status).toBe(200)
    expect((await put(id, ann, sent)).status).toBe(409)
    expect((await put(id, bob, sent)).status).toBe(404)
    expect(server.services.decks.list(ann.playerId)).toHaveLength(1)
    expect(server.services.decks.list(bob.playerId)).toEqual([])
  })

  test('decks belong to the signed-in player', async () => {
    server = testServer()
    const { cookie, playerId } = await server.signIn()
    expect((await server.post('/api/decks', deck('someone-else'), { Cookie: cookie })).status).toBe(
      403,
    )
    expect((await server.post('/api/decks', deck(playerId))).status).toBe(401)
    expect(
      (await server.request('/api/decks?playerId=someone-else', { headers: { Cookie: cookie } }))
        .status,
    ).toBe(403)
  })
})

describe('DeckStore', () => {
  test('stores sections the way the previous server did and keeps companions on update', () => {
    const db = testDatabase()
    const store = new DeckStore(db)
    const created = store.create('p1', deck('p1'))
    db.query('UPDATE decks SET cards = ? WHERE deck_id = ?').run(
      JSON.stringify({
        MainDeck: created.mainDeck,
        CommandZone: created.commandZone,
        Companions: [{ cardName: 'Lurrus of the Dream-Den', quantity: 1 }],
      }),
      created.id,
    )
    const updated = store.update(
      'p1',
      created.id,
      deck('p1', { name: 'Renamed', format: 'Timeless', commandZone: [] }),
    )
    expect(updated).toMatchObject({ name: 'Renamed', format: 'Timeless', commandZone: [] })
    expect(db.query('SELECT tile_name, cards FROM decks').get()).toEqual({
      tile_name: 'Mountain',
      cards:
        '{"MainDeck":[{"cardName":"Mountain","quantity":99}],"Companions":[{"cardName":"Lurrus of the Dream-Den","quantity":1}]}',
    })
    expect(store.update('p2', created.id, deck('p2'))).toBeNull()
    expect(store.delete('p2', created.id)).toBe(false)
  })

  test('keeps an unfinished Commander deck', () => {
    const store = new DeckStore(testDatabase())
    const unfinished = deck('p1', { mainDeck: [], commandZone: [] })
    expect(store.create('p1', unfinished)).toMatchObject({ format: 'Commander', commandZone: [] })
  })

  test('a full library refuses another deck', () => {
    const store = new DeckStore(testDatabase(), 1)
    const { id } = store.create('p1', deck('p1'))
    const again = deck('p1', { name: 'Again' })
    expect(() => store.update('p1', crypto.randomUUID(), again, again, true)).toThrow(
      'Your library is full',
    )
    expect(store.update('p1', id, again, deck('p1'), true)).toMatchObject({ name: 'Again' })
    expect(() => store.create('p1', deck('p1'))).toThrow(
      'Your library is full. Delete a deck to save another.',
    )
  })
})

test('starter decks are complete and can be saved', () => {
  const starters = starterDecks.map(({ request }) => request)
  expect(starters.map((starter) => [starter.name, starter.format])).toEqual([
    ['Pauper Green Stompy', 'Timeless'],
    ['Pauper Red Burn', 'Timeless'],
    ['Pauper Blue Tempo', 'Timeless'],
    ['Pauper White Lifegain', 'Timeless'],
    ['Pauper Black Sacrifice', 'Timeless'],
    ['Atraxa - Counter Growth', 'Commander'],
    ['Giada - Angel Tribal', 'Commander'],
    ['Teval - Graveyard Lands', 'Commander'],
    ['Vivi - Spellslinger', 'Commander'],
    ["Y'shtola - Spell Control", 'Commander'],
    ['Cloud - Equipment', 'Commander'],
    ['The Ur-Dragon - Dragon Tribal', 'Commander'],
    ['Hearthhull - Land Sacrifice', 'Commander'],
    ['Krenko - Goblin Swarm', 'Commander'],
  ])
  expect(() => parseStarterDeck('Short', '59 Forest')).toThrow('Invalid starter deck size: Short')
  for (const starter of starters) {
    expect(() => validateDeck({ ...starter, playerId: '' })).not.toThrow()
  }
})

test('the starter inventory loads every seeded deck from its declared file', async () => {
  const directory = new URL('../content/decks/', import.meta.url)
  const files = Array.from(
    new Bun.Glob('**/*.txt').scanSync({ cwd: fileURLToPath(directory) }),
  ).filter((file) => !file.startsWith('constructed/'))
  expect(starterDecks.map(({ file }) => file).sort()).toEqual(files.sort())
  for (const { file, text } of starterDecks) {
    expect(text).toBe(await Bun.file(new URL(file, directory)).text())
  }
})

test('the dev seeder backfills missing decks without replacing existing ones', async () => {
  server = testServer()
  const email = 'dev-seed-test@example.test'
  const { playerId } = await server.signIn(email)
  const store = server.services.decks
  const existing = store.create(playerId, deck(playerId, { name: 'Pauper Green Stompy' }))

  async function seed() {
    const child = Bun.spawn(
      [process.execPath, fileURLToPath(new URL('../tools/dev/seed-dev.mjs', import.meta.url))],
      {
        env: {
          ...process.env,
          FORGE_WEB_DEV_URL: server.base,
          FORGE_WEB_DEV_EMAIL: email,
          FORGE_WEB_DEV_CODE: TEST_LOGIN_CODE,
        },
        stdout: 'ignore',
        stderr: 'pipe',
      },
    )
    expect(await new Response(child.stderr).text()).toBe('')
    expect(await child.exited).toBe(0)
  }

  await seed()
  const saved = store.list(playerId)
  expect(saved[0]).toEqual(existing)
  const missing = starterDecks
    .filter(({ request }) => request.name !== existing.name)
    .sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0))
    .map(({ request }) => ({ ...request, playerId, id: expect.any(String) }))
  expect(saved.slice(1)).toEqual(missing)
  await seed()
  expect(store.list(playerId)).toEqual(saved)
})

test('companion changes participate in account conflicts and can be explicitly cleared', () => {
  const store = new DeckStore(testDatabase())
  const companions = [{ cardName: 'Lurrus of the Dream-Den', quantity: 1 }]
  const start = store.create('p1', deck('p1', { companions }))
  expect(store.find('p1', start.id)?.companions).toEqual(companions)
  expect(store.update('p1', start.id, deck('p1', { companions: [] }), start)).toEqual({
    ...start,
    companions: undefined,
  })
  expect(
    store.update('p1', start.id, deck('p1', { name: 'old', companions }), start),
  ).toHaveProperty('newer')
  expect(() => validateDeck(deck('p1', { companions: [...companions, ...companions] }))).toThrow()
})

test('legacy saves preserve an unknown companion without suppressing current-client conflicts', () => {
  const store = new DeckStore(testDatabase())
  const before = deck('p1')
  const companions = [{ cardName: 'Lurrus of the Dream-Den', quantity: 1 }]
  const start = store.create('p1', { ...before, companions })
  const rename = { ...before, name: 'Renamed' }
  expect(store.update('p1', start.id, rename, before)).toMatchObject({
    name: 'Renamed',
    companions,
  })
  expect(
    store.update(
      'p1',
      start.id,
      { ...rename, name: 'Stale rename', companions: [] },
      { ...rename, companions: [] },
    ),
  ).toHaveProperty('newer')
  expect(store.find('p1', start.id)).toMatchObject({ name: 'Renamed', companions })
})

test('a saved edition survives account storage and an older tab cannot silently replace it', () => {
  const store = new DeckStore(testDatabase())
  const printed = deck('p1', {
    mainDeck: [
      { cardName: 'Mountain', quantity: 99, printing: { setCode: 'ABC', collectorNumber: '01a' } },
    ],
  })
  const created = store.create('p1', printed)
  expect(store.find('p1', created.id)?.mainDeck).toEqual(printed.mainDeck)
  expect(store.update('p1', created.id, deck('p1', { name: 'New' }), deck('p1'))).toEqual({
    newer: created,
  })
  expect(store.update('p1', created.id, { ...printed, name: 'New' }, printed)).toMatchObject({
    name: 'New',
    mainDeck: printed.mainDeck,
  })
  expect(store.update('p1', created.id, deck('p1', { name: 'Leaving' }))).toMatchObject({
    name: 'Leaving',
    mainDeck: printed.mainDeck,
  })
})
