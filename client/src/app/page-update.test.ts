import { afterAll, afterEach, beforeEach, expect, mock, spyOn, test } from 'bun:test'
import type { GreSessionSnapshot } from '@engine/runtime/gre-session'
import type { RouterState } from '@shared/router'

// The stores read browser globals when they load.
const previous = new Map<string, PropertyDescriptor | undefined>()
function stub(key: string, value: unknown): void {
  previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
  Object.defineProperty(globalThis, key, { configurable: true, value })
}
const storage = () => ({ getItem: () => null, setItem: () => {}, removeItem: () => {} })
stub('location', new URL('https://forge.test/'))
stub('localStorage', storage())
stub('sessionStorage', storage())
stub('navigator', { onLine: true })
afterAll(() => {
  for (const [key, descriptor] of previous) {
    if (descriptor) {
      Object.defineProperty(globalThis, key, descriptor)
    } else {
      Reflect.deleteProperty(globalThis, key)
    }
  }
})
void mock.module('@features/game-setup/preconstructed', () => ({
  PRECONSTRUCTED_DECKS: [],
  COMMANDER_DECKS: [],
  startersFor: () => [],
}))

const { holdsUnsaved, updateOnMove } = await import('./page-update')
const { greSession } = await import('@engine/runtime/gre-session')
const { retiredReplayDeliveries } = await import('@engine/replay/retired-replay-deliveries')
const { DecksStore, decksStore } = await import('@features/decks/decks-store')
const { draftStore } = await import('@features/limited/draft-store')
const { sealedStore } = await import('@features/limited/sealed-store')
const { feedbackForm } = await import('@shared/feedback')
const { pageStorage, forgetPageWritesForTest } = await import('@shared/browser-storage')
const { liveRelease } = await import('@shared/release/live-release')
const { featureGates } = await import('@shared/release/feature-gates')
const { resolveRoute } = await import('./routes')

const spies: { mockRestore(): void }[] = []
beforeEach(() => {
  spies.push(spyOn(liveRelease, 'reloadOnMove').mockReturnValue(true))
})
afterEach(() => {
  spies.splice(0).forEach((spy) => spy.mockRestore())
  draftStore.phase = 'idle'
  sealedStore.phase = 'idle'
  decksStore.reset()
  forgetPageWritesForTest()
  Object.assign(navigator, { onLine: true })
})

/** The state of the page at [path], as the router resolves it there. */
function at(path: string): RouterState {
  const page = { location, document: Object.getOwnPropertyDescriptor(globalThis, 'document') }
  const define = (key: string, value: unknown) =>
    Object.defineProperty(globalThis, key, { configurable: true, value })
  define('location', new URL(path, 'https://forge.test'))
  define('document', { querySelector: () => ({ remove: () => {} }) })
  try {
    return resolveRoute(null)
  } finally {
    define('location', page.location)
    if (page.document) {
      Object.defineProperty(globalThis, 'document', page.document)
    } else {
      Reflect.deleteProperty(globalThis, 'document')
    }
  }
}
const move = (from: string, to: string) => updateOnMove(at(from), at(to))

test('a move to another page takes the release', () => {
  expect(move('/play/game?format=constructed', '/decks')).toBe(true)
  expect(move('/decks/abc', '/play/game')).toBe(true)
  expect(move('/', '/play/game')).toBe(true)
  expect(move('/changelog', '/play/limited?mode=sealed')).toBe(true)
  expect(move('/play/game', '/challenge/random')).toBe(true)
})

test('a further move goes along while the page is reloading, back to the page it left too', () => {
  Object.defineProperty(liveRelease, 'reloading', { configurable: true, value: true })
  try {
    expect(move('/play/game', '/play/game')).toBe(true)
    // A start waits too: mounted now, its match would give way to the reload and never try again.
    expect(move('/play/game', '/match/constructed')).toBe(true)
    expect(liveRelease.reloadOnMove).toHaveBeenCalledTimes(2)
  } finally {
    Reflect.deleteProperty(liveRelease, 'reloading')
  }
})

test('a step inside one page stays in it', () => {
  expect(move('/decks', '/decks/abc')).toBe(false)
  expect(move('/decks/new', '/decks/abc')).toBe(false)
  expect(move('/play/limited', '/play/limited?mode=sealed')).toBe(false)
  expect(move('/', '/login')).toBe(false)
})

test('a move into or out of a game stays in the page', () => {
  expect(move('/play/game', '/match/commander')).toBe(false)
  expect(move('/match/commander', '/play/game')).toBe(false)
  expect(move('/challenge/c1', '/play/game')).toBe(false)
})

test('a move between the friends page and a table stays in the page', () => {
  expect(move('/play/friends', '/play/table')).toBe(false)
})

test('a table invite keeps both page moves and game starts on this release while browsing', async () => {
  const { readTableInvite, tableInvite } = await import('@shared/table-invite')
  const invite = readTableInvite(new URL('https://forge.test/play/table?as=2#invite'))
  expect(invite).toMatchObject({ as: 2, path: '/play/table?as=2#invite' })
  try {
    await mock.module('@shared/table-invite', () => ({ tableInvite: invite, readTableInvite }))
    expect(move('/play/table', '/decks')).toBe(false)
    expect(move('/decks', '/play/game')).toBe(false)
    expect(holdsUnsaved()).toBe(true)
  } finally {
    await mock.module('@shared/table-invite', () => ({ tableInvite, readTableInvite }))
  }
})

test('a game that runs behind another page keeps the page', () => {
  const session = spyOn(greSession, 'snapshot')
  spies.push(session)
  for (const browserPhase of ['preparing', 'active', 'recovering', 'failed', 'lost'] as const) {
    session.mockReturnValue({ browserPhase } as GreSessionSnapshot)
    expect(move('/decks', '/play/game')).toBe(false)
  }
})

test('a draft or a sealed pool on its way keeps the page', () => {
  draftStore.phase = 'drafting'
  expect(move('/play/limited', '/decks')).toBe(false)
  draftStore.phase = 'idle'
  sealedStore.phase = 'deck_build'
  expect(move('/play/limited', '/decks')).toBe(false)
})

test('a deck filter, which only the page holds, keeps the page', () => {
  decksStore.setSearchQuery('goblin')
  expect(move('/decks', '/play/game')).toBe(false)
  decksStore.setSearchQuery('')
  decksStore.toggleColor('R')
  expect(move('/decks', '/play/game')).toBe(false)
})

test('the record of a finished game goes out first, and a lost connection keeps the page', () => {
  const replay = { retainedBytes: () => 1, abandon: () => {} }
  retiredReplayDeliveries.retain(replay)
  expect(move('/play/game', '/decks')).toBe(false)
  retiredReplayDeliveries.release(replay)
  Object.assign(navigator, { onLine: false })
  expect(move('/play/game', '/decks')).toBe(false)
})

test('a deck change is unsaved until its save arrives, and after one that failed', async () => {
  let answer: (response: Response) => void = () => {}
  const store = new DecksStore(
    {
      snapshot: () => ({ player: { id: 'p1', name: 'P' }, guest: false }),
      subscribe: () => () => {},
    } as never,
    () => new Promise((resolve) => (answer = resolve)),
    () => Promise.reject(new Error('no index')),
  )
  const deck = { name: 'Red', format: 'Timeless', cards: [], sideboard: [], commandZone: [] }
  const session = store.create(deck)
  expect(store.pending).toBe(false)
  session.change((now) => ({ ...now, name: 'Blue' }))
  expect(store.pending).toBe(true)
  const saving = session.flush()
  expect(store.pending).toBe(true)
  answer(new Response('{}', { status: 500 }))
  await saving
  expect(session.snapshot().save).toBe('failed')
  expect(store.pending).toBe(true)
})

test('unsaved deck changes, writes the browser refused and open feedback are held', () => {
  expect(holdsUnsaved()).toBe(false)
  Object.defineProperty(decksStore, 'pending', { configurable: true, value: true })
  expect(holdsUnsaved()).toBe(true)
  Reflect.deleteProperty(decksStore, 'pending')
  pageStorage(() => null).setItem('forge:game:playerDeck', '{}')
  expect(holdsUnsaved()).toBe(true)
  forgetPageWritesForTest()
  const form = spyOn(feedbackForm, 'snapshot').mockReturnValue({} as never)
  expect(holdsUnsaved()).toBe(true)
  form.mockRestore()
})

test('a stopped feature goes at a move to another page, not while the player changes this one', () => {
  const stops = spyOn(featureGates, 'applyStops')
  spies.push(stops)
  updateOnMove(at('/play/game?format=constructed'), at('/play/game?format=commander'))
  expect(stops).not.toHaveBeenCalled()
  updateOnMove(at('/play/game?format=commander'), at('/decks'))
  expect(stops).toHaveBeenCalledTimes(1)
})
