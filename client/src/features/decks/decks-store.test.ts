import { expect, test } from 'bun:test'
import { DecksStore } from './decks-store'
import type { AuthSnapshot } from '@shared/auth/auth'
import { type DeckContent, type DeckView, type CardMetadata } from './deck-value'
import type { CardIndex } from '@shared/cards/card-index'
import { testCardIndex } from '@shared/cards/card-index-test-fixtures'

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((r) => {
    resolve = r
  })
  return { promise, resolve }
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
const fixture = (id = 'A'): DeckView => ({
  id,
  playerId: 'account-A',
  name: id,
  format: 'Commander',
  mainDeck: [
    { cardName: 'Creature', quantity: 2 },
    { cardName: 'Swamp', quantity: 22 },
  ],
  sideboard: [{ cardName: 'Side spell', quantity: 3 }],
  commandZone: [{ cardName: 'Commander', quantity: 1 }],
})
const cardMetadata = (card: Pick<CardMetadata, 'grpId'> & Partial<CardMetadata>): CardMetadata => ({
  name: null,
  setCode: null,
  rarity: null,
  titleId: null,
  manaCost: null,
  power: null,
  toughness: null,
  loyalty: null,
  defense: null,
  faceLayout: null,
  types: null,
  subtypes: null,
  rulesText: null,
  imageUrl: null,
  keywords: [],
  mechanicHelp: [],
  linkedFaceGrpIds: [],
  abilities: {},
  ...card,
})
const metadata: Record<string, CardMetadata> = {
  1: cardMetadata({
    grpId: 1,
    name: 'Creature',
    types: 'Creature',
    subtypes: 'Elf',
    manaCost: '{1}{G}',
    power: '2',
    toughness: '2',
    rarity: 'Common',
    setCode: 'TEST',
  }),
  2: cardMetadata({ grpId: 2, name: 'Swamp', types: 'Basic Land', subtypes: 'Swamp' }),
  3: cardMetadata({ grpId: 3, name: 'Side spell', types: 'Instant', manaCost: '{5}{U}' }),
  4: cardMetadata({ grpId: 4, name: 'Commander', types: 'Legendary Creature', manaCost: '{3}{G}' }),
}
const cardIndex = testCardIndex(
  Object.values(metadata).map((card) => ({ ...card, name: card.name! })),
)
const newDeck: DeckContent = {
  name: 'new',
  format: 'Timeless',
  cards: [],
  sideboard: [],
  commandZone: [],
}
/** The list follows a save on its own time. */
const settled = () => new Promise((done) => setTimeout(done, 0))

function harness(
  handler?: (path: string, init?: RequestInit) => Promise<Response> | Response,
  cards: () => Promise<CardIndex> = () => Promise.resolve(cardIndex),
) {
  let id: string | null = 'account-A'
  const listeners = new Set<() => void>()
  const requests: { path: string; init?: RequestInit }[] = []
  const values = new Map([
    ['A', fixture()],
    ['B', fixture('B')],
  ])
  const account = {
    snapshot: (): AuthSnapshot => ({
      player: id ? { id, name: 'Test' } : null,
      guest: false,
      ready: true,
      isAuthenticated: id != null,
    }),
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
  const store = new DecksStore(
    account,
    async (path, init) => {
      requests.push({ path, init })
      if (handler) {
        return handler(path, init)
      }
      if (init?.method === 'DELETE') {
        values.delete(path.split('/').at(-1)!)
        return new Response(null, { status: 204 })
      }
      if (init?.method === 'POST' || init?.method === 'PUT') {
        const { replaces: _, ...body } = JSON.parse(init.body as string) as Omit<DeckView, 'id'> & {
          replaces?: unknown
        }
        const deck = { ...body, id: init.method === 'POST' ? 'created' : path.split('/').at(-1)! }
        values.set(deck.id, deck)
        return json(deck)
      }
      return json(path.includes('?') ? [...values.values()] : values.get(path.split('/').at(-1)!))
    },
    cards,
  )
  return {
    store,
    requests,
    values,
    switchAccount: (next: string | null) => {
      id = next
      for (const listener of listeners) {
        listener()
      }
    },
  }
}

const creatures = (quantity: number) => (deck: DeckContent) => ({
  ...deck,
  cards: deck.cards.map((card) => (card.name === 'Creature' ? { ...card, quantity } : card)),
})

test('open, change and reopen preserves exact card identities, metadata and all sections', async () => {
  const { store, requests } = harness()
  await store.fetchDecks()
  const opened = (await store.fetchDeckDetail('A'))!
  expect(opened.stats).toEqual({
    totalCards: 25,
    creatures: 3,
    nonCreatures: 0,
    lands: 22,
    manaCurve: { '2': 2, '4': 1 },
    averageCmc: 8 / 3,
  })
  expect(opened.cards[0]).toMatchObject({
    name: 'Creature',
    manaCost: '{1}{G}',
    typeLine: 'Creature — Elf',
    power: '2',
    setCode: 'TEST',
  })
  const session = await store.open('A')
  session.change((deck) => ({ ...creatures(3)(deck), name: 'Renamed' }))
  await session.flush()
  await settled()
  const request = requests.find(({ init }) => init?.method === 'PUT')!
  expect(JSON.parse(request.init!.body as string)).toMatchObject({
    mainDeck: [
      { cardName: 'Creature', quantity: 3 },
      { cardName: 'Swamp', quantity: 22 },
    ],
    sideboard: fixture().sideboard,
    commandZone: fixture().commandZone,
    companions: [],
    replaces: { name: 'A', companions: [] },
  })
  expect(store.snapshot().decks.find((deck) => deck.id === 'A')).toMatchObject({
    name: 'Renamed',
    cardCount: 26,
  })
  const saved = (await store.fetchDeckDetail('A'))!
  expect(saved.cards[0]).toMatchObject({ quantity: 3, colors: ['G'], typeLine: 'Creature — Elf' })
  expect(saved.content).toContain('[Sideboard]\n3 Side spell')
  expect(requests.filter(({ path }) => path.includes('/cards/'))).toEqual([])
})

test('a deck with two commanders saves and reopens both', async () => {
  const { store, requests } = harness()
  const session = await store.open('A')
  session.change((deck) => ({
    ...deck,
    commandZone: [deck.commandZone[0]!, { ...deck.commandZone[0]!, name: 'Side spell' }],
  }))
  await session.flush()

  const request = requests.find(({ init }) => init?.method === 'PUT')!
  expect(JSON.parse(request.init!.body as string).commandZone).toEqual([
    { cardName: 'Commander', quantity: 1 },
    { cardName: 'Side spell', quantity: 1 },
  ])
  const reopened = (await store.fetchDeckDetail('A'))!
  expect(reopened.content).toContain('[Commander]\n1 Commander\n1 Side spell')
  expect(reopened.commandZone.map((card) => card.name)).toEqual(['Commander', 'Side spell'])
})

test('only the latest detail selection can publish, including loading and errors', async () => {
  const a = deferred<Response>(),
    b = deferred<Response>()
  const { store } = harness((path) => (path.endsWith('/A') ? a.promise : b.promise))
  const first = store.fetchDeckDetail('A'),
    second = store.fetchDeckDetail('B')
  b.resolve(json(fixture('B')))
  expect((await second)?.id).toBe('B')
  a.resolve(json({ error: 'gone' }, 404))
  expect(await first).toBeNull()
  expect(store.snapshot()).toMatchObject({
    loadingDetail: false,
    error: null,
  })
})

test('account switch synchronously clears library, filters and cached metadata and refuses changes to an old deck', async () => {
  const pending = deferred<Response>()
  let delayed = false
  const { store, switchAccount, requests } = harness((path) =>
    delayed ? pending.promise : json(path.includes('?') ? [fixture()] : fixture()),
  )
  await store.fetchDecks()
  const session = await store.open('A')
  store.setSearchQuery('old')
  store.toggleColor('G')
  delayed = true
  const old = store.fetchDeckDetail('B')
  switchAccount('account-B')
  expect(store.snapshot()).toMatchObject({
    accountId: 'account-B',
    decks: [],
    loadingDetail: false,
    error: null,
    searchQuery: '',
  })
  expect(store.snapshot().colorFilter.size).toBe(0)
  pending.resolve(json(fixture('B')))
  expect(await old).toBeNull()
  session.change(creatures(3))
  await session.flush()
  expect(session.snapshot()).toMatchObject({
    save: 'failed',
    error: expect.stringContaining('signed out'),
  })
  expect(requests.some(({ init }) => init?.method === 'PUT')).toBe(false)
})

test('signing out leaves nothing of the saved decks', async () => {
  const { store, switchAccount } = harness((path) =>
    json(path.includes('?') ? [fixture()] : fixture()),
  )
  await store.fetchDecks()
  switchAccount(null)
  expect(store.snapshot()).toMatchObject({ accountId: null, decks: [] })
})

test('reset invalidates pending list and detail without late publications', async () => {
  const listResponse = deferred<Response>(),
    detailResponse = deferred<Response>()
  const { store } = harness((path) =>
    path.includes('?') ? listResponse.promise : detailResponse.promise,
  )
  const list = store.fetchDecks(),
    detail = store.fetchDeckDetail('A')
  store.reset()
  let publications = 0
  store.subscribe(() => publications++)
  listResponse.resolve(json([fixture()]))
  detailResponse.resolve(json(fixture()))
  await Promise.all([list, detail])
  expect(store.snapshot()).toMatchObject({
    decks: [],
    loading: false,
    loadingDetail: false,
    error: null,
  })
  expect(publications).toBe(0)
})

test('save and delete failure retain committed values and expose errors', async () => {
  const { store } = harness((path, init) =>
    init
      ? json({ errors: ['Rejected deck'] }, 400)
      : json(path.includes('?') ? [fixture()] : fixture()),
  )
  await store.fetchDecks()
  const session = await store.open('A')
  session.change((deck) => ({ ...deck, name: 'Lost' }))
  await session.flush()
  expect(session.snapshot()).toMatchObject({ save: 'failed', error: 'Rejected deck' })
  expect(await store.deleteDeck('A')).toBe(false)
  expect(store.snapshot()).toMatchObject({
    decks: [{ name: 'A' }],
    mutating: false,
    error: 'Could not delete your deck. Try again.',
  })
})

test('a deck deleted while it loads cannot reappear', async () => {
  const detail = deferred<Response>()
  const { store } = harness((path, init) =>
    init?.method === 'DELETE'
      ? new Response(null, { status: 204 })
      : path.includes('?')
        ? json([fixture(), fixture('B')])
        : detail.promise,
  )
  await store.fetchDecks()
  const loading = store.fetchDeckDetail('A')
  expect(await store.deleteDeck('A')).toBe(true)
  detail.resolve(json(fixture()))
  expect(await loading).toBeNull()
  expect(store.snapshot().decks.map((deck) => deck.id)).toEqual(['B'])
})

test('a deck made during initial list loading reconciles the complete library', async () => {
  const oldList = deferred<Response>()
  let reads = 0
  const { store } = harness((_path, init) =>
    init?.method === 'POST'
      ? json(fixture('new'))
      : ++reads === 1
        ? oldList.promise
        : json([fixture(), fixture('new')]),
  )
  const loading = store.fetchDecks()
  const session = store.create(newDeck)
  session.change((deck) => ({ ...deck, name: 'New' }))
  await session.flush()
  expect(session.snapshot().id).toBe('new')
  oldList.resolve(json([fixture()]))
  await loading
  await settled()
  expect(store.snapshot().decks.map((deck) => deck.id)).toEqual(['A', 'new'])
})

test('a card index failure after creation keeps the saved identity and makes no second deck', async () => {
  const { store, requests } = harness(
    (_path, init) => (init?.method === 'POST' ? json(fixture('new')) : json([fixture('new')])),
    () => Promise.reject(new Error('index unavailable')),
  )
  const session = store.create(newDeck)
  session.change((deck) => ({ ...deck, name: 'New' }))
  await session.flush()
  expect(session.snapshot()).toMatchObject({ id: 'new', save: 'saved', error: null })
  expect(requests.filter(({ init }) => init?.method === 'POST')).toHaveLength(1)
})

test('old-account save and delete completions cannot change the new account library', async () => {
  for (const method of ['save', 'delete'] as const) {
    const pending = deferred<Response>()
    const { store, switchAccount } = harness((path, init) =>
      init ? pending.promise : json(path.includes('?') ? [fixture()] : fixture()),
    )
    await store.fetchDecks()
    const session = await store.open('A')
    let change: Promise<unknown>
    if (method === 'save') {
      session.change(creatures(3))
      change = session.flush()
    } else {
      change = store.deleteDeck('A')
    }
    switchAccount('account-B')
    let published = 0
    store.subscribe(() => published++)
    pending.resolve(method === 'save' ? json(fixture()) : new Response(null, { status: 204 }))
    await change
    await settled()
    expect(store.snapshot()).toMatchObject({
      accountId: 'account-B',
      decks: [],
      mutating: false,
      error: null,
    })
    expect(published).toBe(0)
  }
})
