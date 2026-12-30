import { afterEach, beforeEach, expect, test } from 'bun:test'
import type { AuthSnapshot } from '@shared/auth/auth'
import type { PageStorage } from '@shared/browser-storage'
import { testCardIndex } from '@shared/cards/card-index-test-fixtures'
import { MAX_DECKS } from '@contract/wire-schemas'
import { testServer } from '../../../../server/test/test-support'
import { BrowserDecks } from './browser-decks'
import type { StoredDeck } from './deck-session'
import type { DeckContent } from './deck-value'
import { DecksStore } from './decks-store'

type Player = { cookie: string; playerId: string }
type Send = () => Promise<Response>
type Network = (send: Send, path: string, init?: RequestInit) => Promise<Response>

let server: ReturnType<typeof testServer>
let ann: Player
beforeEach(async () => {
  server = testServer()
  ann = await server.signIn()
})
afterEach(() => server.stop())

const elves = (quantity = 4, more: Partial<StoredDeck> = {}): StoredDeck => ({
  name: 'Elves',
  format: 'Timeless',
  mainDeck: [{ cardName: 'Forest', quantity }],
  sideboard: [],
  commandZone: [],
  ...more,
})
const forests = (quantity: number) => (deck: DeckContent) => ({
  ...deck,
  cards: deck.cards.map((card) => ({ ...card, quantity })),
})
const inAccount = ({ playerId }: Player) =>
  server.services.decks.list(playerId).map(({ id: _, playerId: __, ...deck }) => deck)

function memory(): PageStorage {
  const items = new Map<string, string>()
  return {
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => !!items.set(key, value),
    removeItem: (key) => void items.delete(key),
  }
}

/** One browser: its storage, its session cookie and any number of tabs. */
function browser() {
  const storage = memory()
  const decks = new BrowserDecks(storage)
  let cookie = ''
  let turn: Promise<unknown> = Promise.resolve()
  /** Waits for the moves of every tab. */
  async function settled() {
    let last
    do {
      last = turn
      await last
      await new Promise((done) => setTimeout(done, 5))
    } while (last !== turn)
  }
  return {
    decks,
    settled,
    keep: async (deck: StoredDeck) => {
      const result = await decks.write(null, deck, null)
      return 'saved' in result ? result.saved.id : ''
    },
    tab(first: Player | null = null, network: Network = (send) => send()) {
      let player = first
      cookie = player?.cookie ?? ''
      const listeners = new Set<() => void>()
      const store = new DecksStore(
        {
          snapshot: (): AuthSnapshot => ({
            player: player && { id: player.playerId, name: 'Test' },
            guest: false,
            ready: true,
            isAuthenticated: player !== null,
          }),
          subscribe: (listener) => {
            listeners.add(listener)
            return () => listeners.delete(listener)
          },
        },
        (path, init) =>
          network(
            () => server.request(path, { ...init, headers: { ...init?.headers, Cookie: cookie } }),
            path,
            init,
          ),
        () => Promise.resolve(testCardIndex([])),
        new BrowserDecks(storage),
        (work) => {
          const mine = turn.then(work)
          turn = mine.catch(() => {})
          return mine
        },
      )
      return {
        store,
        signIn: (next: Player | null) => {
          player = next
          cookie = next?.cookie ?? ''
          for (const listener of listeners) {
            listener()
          }
        },
      }
    },
  }
}

const isSave = (init?: RequestInit) => init?.method === 'PUT' || init?.method === 'POST'
/** The save arrives, its answer does not. */
const lostAnswer: Network = async (send, _path, init) => {
  const response = await send()
  if (isSave(init)) {
    throw new TypeError('Failed to fetch')
  }
  return response
}
/** Runs [then] when the first save has arrived, before the page hears of it. */
function afterFirstSave(then: () => unknown): Network {
  let done = false
  return async (send, _path, init) => {
    const response = await send()
    if (isSave(init) && !done) {
      done = true
      await then()
    }
    return response
  }
}

test('signing in moves every deck with all it holds', async () => {
  const { keep, tab, decks, settled } = browser()
  const full = elves(60, {
    mainDeck: [
      { cardName: 'Forest', quantity: 60, printing: { setCode: 'LEA', collectorNumber: '294' } },
    ],
    sideboard: [{ cardName: 'Naturalize', quantity: 2 }],
    commandZone: [{ cardName: 'Ezuri, Renegade Leader', quantity: 1 }],
    companions: [{ cardName: 'Lurrus of the Dream-Den', quantity: 1 }],
    format: 'Commander',
  })
  const ids = [await keep(full), await keep(elves(4)), await keep(elves(4)), await keep(elves(5))]
  const { store, signIn } = tab()
  await store.fetchDecks()
  signIn(ann)
  await settled()
  expect(inAccount(ann)).toHaveLength(4)
  expect(inAccount(ann)).toEqual(expect.arrayContaining([full, elves(4), elves(4), elves(5)]))
  expect(decks.list()).toEqual([])
  expect(store.snapshot()).toMatchObject({ moved: 4, loaded: true })
  expect(store.snapshot().decks).toHaveLength(4)
  // A remembered id still opens its deck.
  expect((await store.open(ids[0]!)).snapshot()).toMatchObject({
    id: store.currentId(ids[0]!),
    deck: { sideboard: [{ name: 'Naturalize' }] },
  })
  expect((await store.fetchDeckDetail(ids[3]!))?.stats.totalCards).toBe(5)
})

test('a page opened with a session moves decks left by earlier visits', async () => {
  const { keep, tab, decks, settled } = browser()
  await keep(elves())
  tab(ann)
  await settled()
  expect(inAccount(ann)).toEqual([elves()])
  expect(decks.list()).toEqual([])
})

test('a lost answer makes no second deck, also when the deck changed before the retry', async () => {
  const { keep, tab, decks, settled } = browser()
  const id = await keep(elves(4))
  for (const quantity of [4, 5, 6]) {
    await decks.write(id, elves(quantity), null)
    tab(ann, lostAnswer)
    await settled()
    expect(decks.find(id)).toMatchObject(elves(quantity))
    expect(inAccount(ann)).toHaveLength(1)
  }
  // This one never arrives, so the account is two versions behind.
  await decks.write(id, elves(7), null)
  tab(ann, (send, _path, init) => (isSave(init) ? Promise.reject(new TypeError()) : send()))
  await settled()
  await decks.write(id, elves(8), null)
  tab(ann)
  await settled()
  expect(inAccount(ann)).toEqual([elves(8)])
  expect(decks.list()).toEqual([])
})

test('a deck changed in the account and here after a lost answer stays in both versions', async () => {
  const { keep, tab, decks, settled } = browser()
  const id = await keep(elves(4))
  const untouched = await keep(elves(10))
  tab(ann, lostAnswer)
  await settled()
  // The first failure ends that visit, so the second deck goes with the next one.
  tab(ann, lostAnswer)
  await settled()
  tab(ann)
  const { decks: account } = server.services
  const change = (from: number, to: number) => {
    const saved = account.list(ann.playerId).find((d) => d.mainDeck[0]!.quantity === from)
    if (saved) {
      account.update(ann.playerId, saved.id, { ...saved, ...elves(to) })
    }
  }
  await settled()
  expect(decks.list()).toEqual([])
  // An older tab writes both back under their old ids, one of them with a change of its own.
  change(4, 41)
  change(10, 11)
  await decks.write(id, elves(42), null)
  await decks.write(untouched, elves(10), null)
  tab(ann)
  await settled()
  expect(inAccount(ann).map((deck) => deck.mainDeck[0]!.quantity)).toEqual(
    expect.arrayContaining([41, 42, 11]),
  )
  expect(inAccount(ann)).toHaveLength(3)
  expect(decks.list()).toEqual([])
})

test('two tabs move a deck once, and both keep it open', async () => {
  const { keep, tab, settled } = browser()
  const id = await keep(elves(4))
  const one = tab()
  const two = tab()
  const session = await two.store.open(id)
  one.signIn(ann)
  two.signIn(ann)
  await settled()
  expect(inAccount(ann)).toEqual([elves(4)])
  session.change(forests(9))
  await session.flush()
  expect(session.snapshot()).toMatchObject({ id: one.store.currentId(id), save: 'saved' })
  expect(inAccount(ann)).toEqual([elves(9)])
})

test('a second tab shows moved decks and keeps changes it could not save', async () => {
  const { keep, tab, settled } = browser()
  const id = await keep(elves(4))
  await keep(elves(5))
  let offline = false
  const two = tab(ann, (send, _path, init) =>
    offline && isSave(init) ? Promise.reject(new TypeError()) : send(),
  ).store
  two.reset()
  await two.fetchDecks()
  const session = await two.open(id)
  tab(ann)
  await settled()
  offline = true
  session.change(forests(9))
  await session.flush()
  await two.otherTabSaved()
  await settled()
  const now = two.currentId(id)
  expect(now).not.toBe(id)
  expect(two.snapshot().decks.map((deck) => deck.id)).toContain(now)
  expect(two.snapshot().decks).toHaveLength(2)
  expect(await two.open(now)).toBe(session)
  offline = false
  await session.flush()
  expect(inAccount(ann)).toEqual(expect.arrayContaining([elves(9), elves(5)]))
})

test('changes made while the deck moves reach the account', async () => {
  const { keep, tab, decks, settled } = browser()
  const id = await keep(elves(4))
  const { store, signIn } = tab(
    null,
    afterFirstSave(async () => {
      session.change(forests(5))
      await session.flush()
      // Not saved yet when the answer comes.
      setTimeout(() => session.change(forests(6)), 0)
    }),
  )
  const session = await store.open(id)
  signIn(ann)
  await settled()
  await session.flush()
  expect(session.snapshot()).toMatchObject({ id: store.currentId(id), save: 'saved' })
  expect(session.snapshot().id).not.toBe(id)
  expect(inAccount(ann)).toEqual([elves(6)])
  expect(decks.list()).toEqual([])
})

test('an account switch during the move gives nobody a second copy', async () => {
  const bob = await server.signIn()
  const { keep, tab, decks, settled } = browser()
  await keep(elves(4))
  await keep(elves(5))
  const page = tab(
    null,
    afterFirstSave(() => page.signIn(bob)),
  )
  page.signIn(ann)
  await settled()
  expect(inAccount(ann)).toHaveLength(1)
  expect(inAccount(bob)).toHaveLength(1)
  expect([...inAccount(ann), ...inAccount(bob)]).toEqual(
    expect.arrayContaining([elves(4), elves(5)]),
  )
  expect(decks.list()).toEqual([])
  expect(page.store.snapshot().decks).toHaveLength(1)
})

test('signing out during the move leaves the other decks usable here', async () => {
  const { keep, tab, decks, settled } = browser()
  await keep(elves(4))
  await keep(elves(5))
  const page = tab(
    null,
    afterFirstSave(async () => {
      page.signIn(null)
      await page.store.fetchDecks()
      expect(page.store.snapshot().decks).toHaveLength(2)
    }),
  )
  page.signIn(ann)
  await settled()
  const [left] = decks.list()
  expect(decks.list()).toHaveLength(1)
  expect(page.store.snapshot().decks.map(({ id }) => id)).toEqual([left!.id])
  const session = await page.store.open(left!.id)
  session.change(forests(6))
  await session.flush()
  expect(decks.list()).toMatchObject([elves(6)])
})

test('decks over the account limit stay here and open as before', async () => {
  for (let i = 1; i < MAX_DECKS; i++) {
    server.services.decks.create(ann.playerId, { ...elves(), playerId: ann.playerId })
  }
  const { keep, tab, decks, settled } = browser()
  await keep(elves(4))
  await keep(elves(5))
  const { store } = tab(ann)
  await settled()
  expect(inAccount(ann)).toHaveLength(MAX_DECKS)
  const [left] = decks.list()
  expect(decks.list()).toHaveLength(1)
  expect(store.snapshot()).toMatchObject({ moved: 1, error: null })
  expect((await store.open(left!.id)).snapshot().id).toBe(left!.id)
})

test('a deck the server refuses does not hold up the others', async () => {
  const { keep, tab, decks, settled } = browser()
  await keep(elves(4))
  await keep(elves(251))
  tab(ann)
  await settled()
  expect(inAccount(ann)).toEqual([elves(4)])
  expect(decks.list()).toMatchObject([elves(251)])
})

test('a server from before the move leaves the decks here', async () => {
  const { keep, tab, decks, settled } = browser()
  await keep(elves(4))
  const before: Network = (send, _path, init) =>
    init?.method === 'PUT' ? Promise.resolve(new Response(null, { status: 404 })) : send()
  const { store } = tab(ann, before)
  await settled()
  expect(inAccount(ann)).toEqual([])
  expect(decks.list()).toMatchObject([elves(4)])
  expect(store.snapshot()).toMatchObject({ moved: 0, error: null, decks: [{ name: 'Elves' }] })
  tab(ann)
  await settled()
  expect(inAccount(ann)).toEqual([elves(4)])
})

test('a deck deleted while it moves is gone from both places', async () => {
  const { keep, tab, decks, settled } = browser()
  const id = await keep(elves(4))
  let deleting: Promise<boolean> | undefined
  const { store } = tab(
    ann,
    afterFirstSave(() => {
      deleting = store.deleteDeck(id)
    }),
  )
  await settled()
  expect(await deleting).toBe(true)
  expect(inAccount(ann)).toEqual([])
  expect(decks.list()).toEqual([])
  expect(store.snapshot().decks).toEqual([])
})

test('a deck deleted after a lost answer does not come back from the account', async () => {
  const { keep, tab, decks, settled } = browser()
  const id = await keep(elves(4))
  const { store } = tab(ann, lostAnswer)
  await settled()
  expect(inAccount(ann)).toEqual([elves(4)])
  expect(await store.deleteDeck(id)).toBe(true)
  expect(inAccount(ann)).toEqual([])
  expect(decks.list()).toEqual([])
  // A page that lists the account's copy shows two decks, and deletes the one asked for.
  const twin = await keep(elves(6))
  tab(ann, lostAnswer)
  await settled()
  const refused: Network = (send, _path, init) =>
    isSave(init) ? Promise.reject(new TypeError()) : send()
  const later = tab(ann, refused).store
  await settled()
  expect(later.snapshot().decks).toHaveLength(2)
  expect(await later.deleteDeck(twin)).toBe(true)
  expect(inAccount(ann)).toEqual([elves(6)])
  expect(decks.list()).toEqual([])
  // One that never arrived is only here.
  const other = await keep(elves(5))
  const offline = tab(ann, refused).store
  await settled()
  expect(await offline.deleteDeck(other)).toBe(true)
  expect(decks.list()).toEqual([])
})

test('a list pasted again after its deck moved is another deck', async () => {
  const { keep, tab, settled } = browser()
  const first = await keep(elves(4))
  tab(ann)
  await settled()
  expect(await keep(elves(4))).not.toBe(first)
  tab(ann)
  await settled()
  expect(inAccount(ann)).toEqual([elves(4), elves(4)])
})
